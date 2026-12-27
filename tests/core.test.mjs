// Run: node --test tests/core.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const SV = new Function(html.match(/<script id="core">([\s\S]*?)<\/script>/)[1] + ';return SV')();
const C3 = {tonic:0, type:'major', octave:3};
const targets = SV.buildTargets(SV.EXERCISES.find(e => e.id === 'up').notes, C3, 72);
// Simulated singer: cents and dB are functions of (time, note index).
const sing = (cents = () => 0, db = () => -20) => {
  const out = [];
  targets.forEach((n, i) => { for (let t = n.start; t < n.start + n.dur; t += .025) out.push({t, midi:n.midi + cents(t, i) / 100, db:db(t, i)}); });
  return out;
};

test('pitch detection stays within 3 cents across the vocal range', () => {
  for (const sr of [44100, 48000]) for (let m = 38; m <= 84; m++) {
    const f = SV.midiToHz(m + .3), buf = new Float32Array(Math.floor(sr * .055));
    for (let i = 0; i < buf.length; i++) for (let h = 1; h <= 6; h++) buf[i] += .1 * Math.sin(2 * Math.PI * f * h * i / sr + h) / (h === 1 ? 3 : h);
    const got = SV.detectPitch(buf, sr);
    assert.ok(got && Math.abs(1200 * Math.log2(got / f)) < 3, `midi ${m} at ${sr}: ${got} instead of ${f}`);
  }
});
test('noise and silence have no pitch', () => {
  assert.equal(SV.detectPitch(new Float32Array(2640), 48000), null);
  let s = 1; const noise = Float32Array.from({length:2640}, () => (s = s * 16807 % 2147483647) / 2147483647 - .5);
  assert.equal(SV.detectPitch(noise, 48000), null);
});
test('scales are spelled with one letter per degree', () => {
  const spell = (pc, type) => SV.SCALES[type].steps.map((s, i) => SV.spell(pc, type, i, s)).join(' ');
  assert.equal(spell(0, 'major'), 'C D E F G A B C');
  assert.equal(spell(6, 'major'), 'G♭ A♭ B♭ C♭ D♭ E♭ F G♭');
  assert.equal(spell(9, 'harmonic'), 'A B C D E F G♯ A');
});
test('melodic minor uses the natural form on the way down', () => {
  const t = SV.buildTargets([1,2,3,4,5,6,7,8,7,6,5,4,3,2,1].map(d => [d, 1]), {tonic:9, type:'melodic', octave:3}, 60);
  assert.equal(t.map(n => n.midi - 57).join(), '0,2,3,5,7,9,11,12,10,8,7,5,3,2,0');
});
test('accurate singing scores 100 on both', () => {
  const r = SV.scoreExercise(sing(), targets);
  assert.deepEqual([r.intonation, r.volume], [100, 100]);
});
test('being further off scores lower, and flat is reported as negative', () => {
  const [a, b] = [-20, -40].map(c => SV.scoreExercise(sing(() => c), targets));
  assert.ok(a.intonation > b.intonation && b.intonation > 0);
  assert.ok(Math.abs(b.notes[0].cents + 40) < 1);
});
test('natural vibrato is not punished', () => {
  assert.ok(SV.scoreExercise(sing(t => 50 * Math.sin(2 * Math.PI * 5.5 * t)), targets).intonation >= 90);
});
test('singing the whole exercise an octave away is accepted', () => {
  const r = SV.scoreExercise(sing(() => 1200), targets);
  assert.deepEqual([r.intonation, r.shift], [100, -12]);
});
test('volume changes lower only the volume score', () => {
  const r = SV.scoreExercise(sing(() => 0, (t, i) => i % 2 ? -26 : -16), targets);
  assert.equal(r.intonation, 100);
  assert.ok(r.volume < 60);
});
test('silence gets no score, and one missed note scores zero', () => {
  assert.equal(SV.scoreExercise(sing().map(f => ({...f, midi:null})), targets).ok, false);
  const n = targets[2], r = SV.scoreExercise(sing().map(f => f.t >= n.start && f.t < n.start + n.dur ? {...f, midi:null} : f), targets);
  assert.equal(r.notes[2].score, 0);
  assert.equal(r.intonation, 88);
});
test('HANDOVER merge: newer settings win, results are joined, bad data is dropped', () => {
  const res = id => ({id, at:+id, ex:'up', tonic:0, type:'major', intonation:80, volume:70});
  const m = SV.mergeState({savedAt:5, settings:{bpm:60}, history:[res('1'), res('2')]},
    {savedAt:9, settings:{bpm:90, tonic:99}, history:[res('2'), res('3'), {id:'x'}]});
  assert.equal(m.history.map(r => r.id).join(), '1,2,3');
  assert.deepEqual([m.settings.bpm, m.settings.tonic, m.savedAt], [90, 0, 9]);
  assert.equal(SV.mergeState(m, {savedAt:1, settings:{bpm:50}}).settings.bpm, 90);
});
