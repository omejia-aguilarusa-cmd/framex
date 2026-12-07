import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProject, snapshot, saveEdits, undo, redo, state, assetsFor } from '../project.mjs';

test('edits retain the previous timeline, reject stale proposals, and undo in order', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-x-test-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const file = createProject(tmp, 'Prueba', { width: 320, height: 180, fps: 24, duration: 2 });
  const first = snapshot(file);
  const add = { op: 'add', clip: { id: 'sign', name: 'Letrero', kind: 'text', text: 'Señal', start: 0, duration: 1, track: 1, font: 'italic' } };
  const edit = saveEdits(file, first.revision, [add]);
  assert(edit.canUndo);
  assert.throws(() => saveEdits(file, first.revision, [add]), /Timeline changed/);
  assert.throws(() => saveEdits(file, edit.revision, [{ op: 'project', changes: { duration: .4 } }]), /clip duration|beyond the timeline/);
  assert.equal(snapshot(file).revision, edit.revision);
  const changed = saveEdits(file, edit.revision, [{ op: 'project', changes: { width: 180, height: 320 } }]);
  assert.equal(changed.project.height, 320);
  assert.equal(undo(file, changed.revision).revision, edit.revision);
  assert.equal(undo(file, edit.revision).revision, first.revision);
  assert.equal(state(file).canUndo, false);
  assert(state(file).canRedo);
  assert.throws(()=>redo(file,changed.revision),/Timeline changed/);
  assert.equal(redo(file,first.revision).revision,edit.revision);
  assert.equal(redo(file,edit.revision).revision,changed.revision);
  assert.equal(state(file).canRedo,false);
  undo(file,changed.revision);undo(file,edit.revision);

  const sample = [...assetsFor(file).values()].find(a => a.kind === 'audio' && a.duration > .25);
  assert(sample, 'the offline installation includes audio');
  const withAsset = saveEdits(file, first.revision, [{ op: 'add', clip: { id: 'sound', name: 'Sound', kind: 'audio', start: 0, duration: .25, src: sample.src } }]);
  assert(fs.existsSync(path.join(path.dirname(file), sample.src)));
  assert.equal(withAsset.canRedo,false);
  assert.throws(()=>redo(file,withAsset.revision),/no saved edit/);
  assert.equal(undo(file, withAsset.revision).revision, first.revision);
});
