const round = value => Number(value.toFixed(6));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function dragTiming({clip, project, mode, delta, targets, tolerance, sourceDuration}) {
  const start = clip.start, end = start + clip.duration;
  const timedMedia = clip.kind === 'audio' || clip.kind === 'video';
  const sourceIn = clip.in ?? 0;
  const minLength = Math.min(clip.duration, 1 / project.fps);
  let min = -start, max = project.duration - end;
  if (mode === 'left') {
    if (timedMedia) min = Math.max(min, -sourceIn);
    max = clip.duration - minLength;
  } else if (mode === 'right') {
    min = minLength - clip.duration;
    if (timedMedia && sourceDuration > 0) max = Math.min(max, Math.max(0, sourceDuration - sourceIn - clip.duration));
  }
  const edges = mode === 'move' ? [start, end] : [mode === 'left' ? start : end];
  let shift = delta === 0 ? 0 : Math.round((edges[0] + delta) * project.fps) / project.fps - edges[0];
  let distance = tolerance;
  for (const edge of edges) for (const target of targets) {
    const candidate = target - edge, gap = Math.abs(candidate - delta);
    if (delta !== 0 && gap <= distance && candidate >= min && candidate <= max) {
      shift = candidate;
      distance = gap;
    }
  }
  shift = clamp(shift, min, max);
  const changes = {};
  if (mode !== 'right') changes.start = round(start + shift);
  if (mode !== 'move') {
    changes.duration = round(clip.duration + (mode === 'left' ? -shift : shift));
    if (mode === 'left' && timedMedia) changes.in = round(sourceIn + shift);
    const fadeLength = (clip.fadeIn ?? 0) + (clip.fadeOut ?? 0);
    if (fadeLength > changes.duration) {
      const fadeIn = round((clip.fadeIn ?? 0) * changes.duration / fadeLength);
      changes.fadeIn = fadeIn;
      changes.fadeOut = round(changes.duration - fadeIn);
    }
  }
  return changes;
}

export function installClipDragging(tracks, {context, release, commit, notice}) {
  tracks.addEventListener('pointerdown', event => {
    const button = event.target.closest('button[data-clip]');
    if (!button || event.button !== 0 || !event.isPrimary) return;
    const info = context(button.dataset.clip);
    if (!info) return;
    const {clip, project, revision, sourceDuration, targets} = info;
    const rail = button.parentElement, secondsPerPixel = project.duration / rail.clientWidth;
    const mode = event.target.dataset.trim || 'move';
    const pointer = event.pointerId;
    let dragging = false, changes, targetLane;
    function move(e) {
      if (e.pointerId !== pointer) return;
      const dx = e.clientX - event.clientX, dy = e.clientY - event.clientY;
      if (!dragging && Math.max(Math.abs(dx), Math.abs(dy)) < 4) return;
      dragging = true;
      changes = dragTiming({clip, project, mode, delta: dx * secondsPerPixel, targets, tolerance: 7 * secondsPerPixel, sourceDuration});
      targetLane?.classList.remove('drop-lane');
      if (mode === 'move') {
        targetLane = document.elementFromPoint(e.clientX, e.clientY)?.closest('.lane');
        if (targetLane) {
          changes.track = Number(targetLane.dataset.track);
          targetLane.classList.add('drop-lane');
        }
      }
      button.classList.add('dragging');
      button.style.left = 100 * (changes.start ?? clip.start) / project.duration + '%';
      button.style.width = 100 * (changes.duration ?? clip.duration) / project.duration + '%';
    }
    function finish(e) {
      if (e.pointerId !== pointer) return;
      release();
      button.removeEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.removeEventListener(type, finish);
      if (button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer);
      if (!dragging) return;
      targetLane?.classList.remove('drop-lane');
      button.classList.remove('dragging');
      button.style.left = 100 * clip.start / project.duration + '%';
      button.style.width = 100 * clip.duration / project.duration + '%';
      // Suppress the synthetic click that otherwise focuses the assistant after a drag.
      const suppress = click => click.stopImmediatePropagation();
      button.addEventListener('click', suppress, true);
      setTimeout(() => button.removeEventListener('click', suppress, true), 0);
      if (e.type !== 'pointerup' || !Object.keys(changes).some(k => changes[k] !== (clip[k] ?? 0))) return;
      commit(clip.id, changes, revision).catch(error => notice(error.message, true));
    }
    button.setPointerCapture(pointer);
    button.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, finish);
  });
}

function cueTime(value) {
  const match = /^(\d{2,}):([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(value);
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000 : NaN;
}

export function readCaptions(source) {
  const blocks = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n+/);
  return blocks.map((block, index) => {
    const lines = block.split('\n');
    if (/^\d+$/.test(lines[0].trim())) lines.shift();
    const bounds = lines.shift().trim().split(/\s*-->\s*/);
    const [start, end] = bounds.map(cueTime);
    const text = lines.join('\n').trim();
    if (bounds.length !== 2 || !(end > start) || !text || end > 86400) throw Error('Invalid SRT cue '+(index+1)+'. Check its times and text.');
    return {start, duration: round(end - start), text};
  });
}

export function writeCaptions(clips) {
  function stamp(seconds) {
    const ms = Math.round(seconds * 1000);
    return [Math.floor(ms/3600000), Math.floor(ms/60000)%60, Math.floor(ms/1000)%60]
      .map(n => String(n).padStart(2,'0')).join(':') + ',' + String(ms%1000).padStart(3,'0');
  }
  return clips.map((c,i) => (i+1)+'\n'+stamp(c.start)+' --> '+stamp(c.start+c.duration)+'\n'+c.text+'\n').join('\n');
}
