const tidy = str => String(str ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const quoted = text => [...text.matchAll(/["“«]([^"”»]+)["”»]/g)].map(match => match[1].trim());
const numberWords = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  un: 1,
  uno: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10
};
const timeToken = '(\\d+(?::\\d{1,2})?(?:[.,]\\d+)?)';
const unit = '(?:\\s*(?:segundos?|seconds?|secs?|s)\\b)?';
const seconds = text => text.replace(',', '.').split(':').reduce((s, n) => s * 60 + Number(n), 0);
const round = n => Math.round(n * 1000000) / 1000000;
function timing(q, total, defaultStart, defaultDuration) {
  const marker = '(?:(?:el|los)\\s+)?(?:segundos?\\s+)?';
  const range = q.match(new RegExp('\\b(?:from|between|desde|del?|entre)\\s+' + marker + timeToken + unit + '\\s*(?:-|–|al?|hasta|to|and|y)\\s*' + marker + timeToken + unit));
  if (range)
    return {
      start: seconds(range[1]),
      duration: round(seconds(range[2]) - seconds(range[1])),
      range: true
    };
  const last = q.match(new RegExp('(?:last|ultimos?|ultimas?)\\s+' + timeToken + unit));
  if (last)
    return {
      start: round(total - seconds(last[1])),
      duration: seconds(last[1])
    };
  const first = q.match(new RegExp('(?:first|primeros?|primeras?)\\s+' + timeToken + unit));
  if (first)
    return {
      start: 0,
      duration: seconds(first[1])
    };
  const at = q.match(new RegExp('(?:\\bat\\b|\\bfrom\\b|\\bdesde\\b|\\bal segundo\\b|\\ba los\\b|\\ben el segundo\\b|\\ba\\b)\\s*(?:el segundo\\s+)?' + timeToken + unit));
  const length = q.match(new RegExp('(?:for|durante|por|lasting|duration|duracion(?: de)?)\\s+' + timeToken + unit));
  const start = at ? seconds(at[1]) : defaultStart;
  return {
    start,
    duration: length ? seconds(length[1]) : Math.min(defaultDuration, total - start)
  };
}
function target(items, request, exact = []) {
  const norm = x => tidy(x).replace(/[^\p{L}\d]+/gu, ' ').trim();
  const q = ' ' + norm(request) + ' ';
  const rank = items.map(item => {
    const keys = [
      item.id,
      item.name,
      item.src?.split('/').at(-1)?.replace(/\.[^.]+$/, '')
    ].filter(Boolean).map(norm);
    const score = Math.max(0, ...keys.map(key => exact.some(v => norm(v) === key) ? 10000 + key.length : q.includes(' ' + key + ' ') ? key.length : 0));
    return {
      item,
      score
    };
  }).sort((a, b) => b.score - a.score);
  if (rank.length === 1 && (!exact.length || rank[0].score > 0))
    return rank[0].item;
  if (rank[0]?.score > 0 && rank[0].score > (rank[1]?.score ?? 0))
    return rank[0].item;
  return undefined;
}
function freshId(clips, stem) {
  let id = stem, n = 1;
  while (clips.some(c => c.id === id))
    id = stem + '-' + ++n;
  return id;
}
// Canvas edits use the same validated project operation as the inspector.
export function projectSettings(project, prompt) {
  const q = tidy(prompt).replace(/["“«][^"”»]+["”»]/g, ' ');
  const canvas = /\b(project|proyecto|canvas|lienzo|timeline|secuencia|formato|aspect ratio|relacion de aspecto|resolucion|resolution)\b/.test(q);
  const orientation = q.match(/\b(portrait|vertical|landscape|horizontal|square|cuadrad[oa]|9:16|16:9|1:1)\b/);
  const pixels = q.match(/\b(\d{2,4})\s*[x×]\s*(\d{2,4})\b/);
  const rate = q.match(/\b(\d+(?:[.,]\d+)?)\s*(?:fps|frames per second|fotogramas por segundo)\b/);
  const action = /\b(set|switch|change|convert|make|resize|format|cambia|convierte|pon|ajusta|usa|haz|configura)\b/.test(q);
  if (!canvas && !(action && (orientation || pixels || rate))) return null;
  // Leave multi-step picture edits and clip metadata to the model.
  if (/\b(clip|caption|titulo|title|footage|imagen|image|soundtrack|pista|musica|music)\b/.test(q)) return null;
  const es = /\b(proyecto|lienzo|secuencia|formato|cambia|convierte|pon|ajusta|segundos|resolucion|cuadrad[oa]|renombra|duracion)\b/.test(q);
  const result = (en, sp, operations = []) => ({provider:'offline-rules', summary:es?sp:en, operations});
  const changes = {};
  if (pixels) {
    changes.width = Number(pixels[1]);
    changes.height = Number(pixels[2]);
  } else if (orientation) {
    const short = Math.min(project.width, project.height);
    const long = Math.round(short * 16 / 9 / 2) * 2;
    const square = /square|cuadrad|1:1/.test(orientation[1]);
    const vertical = /portrait|vertical|9:16/.test(orientation[1]);
    changes.width = square || vertical ? short : long;
    changes.height = square || !vertical ? short : long;
  }
  if (rate) changes.fps = seconds(rate[1]);
  const length = q.match(/(\d+(?:[.,]\d+)?)\s*(?:seconds?|segundos?|secs?|s)\b/);
  if (canvas && length) changes.duration = seconds(length[1]);
  if (canvas && /\b(rename|renombra|name|nombre)\b/.test(q) && quoted(prompt).length === 1)
    changes.name = quoted(prompt)[0];
  if (!Object.keys(changes).length) return null;
  const {width,height,fps,duration} = {...project,...changes};
  if (![width,height].every(n=>Number.isInteger(n)&&n>=2&&n<=8192&&n%2===0) || !(fps>=1&&fps<=240) || !(duration>=1/fps&&duration<=86400))
    return result('Choose even dimensions from 2 to 8192 pixels, 1–240 fps and a duration up to 24 hours.', 'Elige dimensiones pares de 2 a 8192 píxeles, de 1 a 240 fps y una duración máxima de 24 horas.');
  if (project.clips.some(clip=>clip.start+clip.duration>duration+.00001))
    return result('A clip extends past the requested end. Trim it first.', 'Hay un clip que termina después del nuevo final. Recórtalo primero.');
  return result('Update the project settings.', 'Cambiar los ajustes del proyecto.', [{op:'project',changes}]);
}

export function manualProposal(project, assets, prompt, context = {}) {
  const settings = projectSettings(project, prompt);
  if (settings) return settings;
  const words = quoted(prompt);
  const bare = prompt.replace(/["“«][^"”»]+["”»]/g, ' ');
  const q = tidy(bare).replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|un|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\b/g, w => String(numberWords[w]));
  const es = /\b(agrega|anade|pon|coloca|inserta|titulo|texto|mueve|recorta|quita|elimina|borra|sube|baja|cambia|reduce el|audio de|musica|volumen|desvanece|aplica|segundos)\b/.test(q);
  const respond = (en, sp, operations = []) => ({
    provider: 'offline-rules',
    summary: es ? sp : en,
    operations
  });
  const unsupported = () => respond('Try a quoted title, a named clip trim or move, or an audio gain. Specify times in seconds.', 'Prueba con un título entre comillas, un recorte de un clip por nombre o el volumen de una pista. Indica los tiempos en segundos.');
  const ambiguous = () => respond('Name the matching clip or media file in quotes.', 'Indica entre comillas el nombre del clip o del archivo.');
  const check = (start, duration) => Number.isFinite(start) && start >= 0 && duration > 0 && start + duration <= project.duration + 0.000001;
  const invalid = () => respond('The requested time range must fit inside the timeline.', 'El intervalo solicitado debe quedar dentro de la línea de tiempo.');
  const set = (clip, changes) => respond('Update ' + clip.name + '.', 'Cambiar «' + clip.name + '».', [{
      op: 'set',
      id: clip.id,
      changes
    }]);
  const add = /\b(add|insert|place|create|agrega|agregar|anade|anadir|inserta|coloca|pon|crea)\b/.test(q);
  const title = /\b(title|text|caption|titulo|texto|rotulo|subtitulo)\b/.test(q);
  const audio = /\b(sound|soundtrack|music|audio|sfx|musica|sonido|efecto|volumen|volume|gain)\b/.test(q);
  const kind = title ? 'text' : audio ? 'audio' : /\b(image|imagen|foto|picture|photo)\b/.test(q) ? 'image' : /\b(video|footage|toma)\b/.test(q) ? 'video' : null;
  const matching = project.clips.filter(c => !kind || c.kind === kind);
  const fade = /\b(fade|fundido|desvanecimiento)\b/.test(q);
  if (add && !fade) {
    const clipKind = kind;
    if (!clipKind)
      return unsupported();
    const name = words[0];
    const asset = clipKind === 'text' ? null : target(assets.filter(a => a.kind === clipKind || clipKind === 'audio' && a.kind === 'video' && q.includes('video')), prompt, words);
    if (clipKind === 'text' && !name)
      return respond('Put the exact title in double quotes.', 'Escribe el título exacto entre comillas.');
    if (clipKind !== 'text' && !asset)
      return ambiguous();
    const {start, duration} = timing(q, project.duration, context.playhead ?? 0, Math.min(asset?.duration || 3, project.duration));
    if (!check(start, duration) || asset?.duration && duration > asset.duration + 0.001)
      return invalid();
    const track = Math.max(-1, ...project.clips.map(c => c.track ?? 0)) + 1;
    const clip = {
      id: freshId(project.clips, clipKind),
      kind: clipKind,
      name: name || asset.name,
      start,
      duration,
      track
    };
    if (clipKind === 'text')
      clip.text = name;
    else
      clip.src = asset.src;
    return respond('Add ' + clip.name + ' at ' + start + ' s.', 'Añadir «' + clip.name + '» en ' + start + ' s.', [{
        op: 'add',
        clip
      }]);
  }
  const selected = context.clipId && project.clips.find(c => c.id === context.clipId);
  const replacing = (title || selected?.kind === 'text') && /\b(change|replace|rename|set|cambia|sustituye|reemplaza|renombra)\b/.test(q);
  const current = context.clipId ? matching.find(c => c.id === context.clipId) : target(matching, bare, replacing ? words.slice(0, -1) : words);
  if (/\b(sync|align|synchronize|sincroniza|alinea)\b/.test(q)) {
    if (!current) return ambiguous();
    const other = words.length === 1 ? project.clips.filter(c => c.id !== current.id && [c.name,c.id].some(v => tidy(v) === tidy(words[0]))) : [];
    const head = /\b(playhead|cursor|cabezal)\b/.test(q);
    const start = head ? context.playhead : other.length === 1 ? other[0].start : undefined;
    if (start === undefined) return respond('Choose the playhead or quote a reference clip to align their starts.', 'Elige el cursor o indica el clip de referencia entre comillas.');
    return check(start, current.duration) ? set(current, {start}) : invalid();
  }
  if (/\b(delete|remove|elimina|eliminar|borra|quita)\b/.test(q)) {
    if (!current)
      return ambiguous();
    return respond('Remove ' + current.name + '.', 'Eliminar «' + current.name + '».', [{
        op: 'remove',
        id: current.id
      }]);
  }
  if (/\b(volume|gain|louder|quieter|mute|unmute|volumen|ganancia|silencia|silenciar|decibelios|db)\b/.test(q)) {
    const clip = context.clipId ? current?.kind === 'audio' && current : target(project.clips.filter(c => c.kind === 'audio'), prompt, words);
    if (!clip)
      return ambiguous();
    const pct = q.match(/(\d+(?:[.,]\d+)?)\s*%/);
    const db = q.match(/([+-]?\d+(?:[.,]\d+)?)\s*(?:db|decibelios)\b/);
    let volume;
    if (/\b(unmute|reactiva)\b/.test(q))
      volume = 1;
    else if (/\b(mute|silencia|silenciar)\b/.test(q))
      volume = 0;
    else if (pct)
      volume = seconds(pct[1]) / 100;
    else if (db) {
      const value = Number(db[1].replace(',', '.'));
      const down = /\b(lower|reduce|decrease|quieter|baja|reduce|disminuye)\b/.test(q);
      const relative = /\b(by|lower|raise|reduce|increase|decrease|sube|baja|disminuye|aumenta)\b/.test(q) && !/\b(to|hasta|a)\s+[+-]?\d/.test(q);
      volume = (relative ? clip.volume ?? 1 : 1) * 10 ** ((relative && down ? -Math.abs(value) : value) / 20);
    } else
      return unsupported();
    return set(clip, { volume: round(volume) });
  }
  if (/\b(trim|shorten|recorta|acorta|recortar)\b/.test(q)) {
    if (!current)
      return ambiguous();
    const t = timing(q, project.duration, current.start, current.duration);
    const simple = q.match(new RegExp('(?:to|a|duracion de|hasta)\\s+' + timeToken + unit));
    if (t.range) {
      if (t.start < current.start || t.start + t.duration > current.start + current.duration + 0.000001 || !check(t.start, t.duration))
        return invalid();
      const changes = {
        start: t.start,
        duration: t.duration
      };
      if ([
          'video',
          'audio'
        ].includes(current.kind))
        changes.in = round((current.in ?? 0) + t.start - current.start);
      return set(current, changes);
    }
    if (!simple)
      return unsupported();
    const duration = seconds(simple[1]);
    if (!check(current.start, duration) || duration > current.duration)
      return invalid();
    return set(current, { duration });
  }
  if (/\b(move|mueve|mover|shift|desplaza)\b/.test(q)) {
    if (!current)
      return ambiguous();
    const at = q.match(new RegExp('(?:to|at|al segundo|a los|a|en el segundo)\\s+' + timeToken + unit));
    if (!at)
      return unsupported();
    const start = seconds(at[1]);
    return check(start, current.duration) ? set(current, { start }) : invalid();
  }
  if (fade) {
    if (!current)
      return ambiguous();
    const value = q.match(new RegExp(timeToken + '\\s*(?:seconds?|segundos?|secs?|s)\\b'));
    if (!value)
      return unsupported();
    const length = seconds(value[1]);
    const fadeOut = /\b(out|salida|final)\b/.test(q);
    const other = fadeOut ? current.fadeIn : current.fadeOut;
    if (length + (other || 0) > current.duration)
      return invalid();
    return set(current, { [fadeOut ? 'fadeOut' : 'fadeIn']: length });
  }
  if (replacing) {
    if (!current)
      return ambiguous();
    if (!words.length)
      return unsupported();
    return set(current, { text: words.at(-1) });
  }
  return unsupported();
}
