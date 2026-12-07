import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Git fills this in when exporting a source archive (see .gitattributes).
const archiveCommit = '$Format:%ct %H$';

function git(root, ...args) {
  return execFileSync('git', ['--no-optional-locks', '-C', root, ...args], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function commitVersion(metadata) {
  const [seconds, commit] = metadata.trim().split(' ');
  const date = new Date(Number(seconds) * 1000).toISOString();
  return date.slice(0, 10).replaceAll('-', '.') + '.' + date.slice(11, 19).replaceAll(':', '') + '-g' + commit.slice(0, 12);
}

async function fingerprint(root, names) {
  const hash = createHash('sha256');
  for (const name of [...new Set(names)].sort()) {
    const file = path.join(root, name);
    const stat = fs.lstatSync(file, {throwIfNoEntry: false});
    hash.update(name + '\0');
    if (stat?.isFile()) {
      const content = createHash('sha256');
      for await (const chunk of fs.createReadStream(file)) content.update(chunk);
      hash.update('file:' + (stat.mode & 0o111) + ':' + content.digest('hex'));
    } else if (stat?.isSymbolicLink()) {
      hash.update('link:' + fs.readlinkSync(file));
    } else if (stat?.isDirectory() && fs.existsSync(path.join(file, '.git'))) {
      hash.update('submodule:' + git(file, 'rev-parse', 'HEAD').trim());
    } else {
      hash.update(stat ? 'other' : 'deleted');
    }
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

export async function buildVersion(root = import.meta.dirname) {
  if (fs.existsSync(path.join(root, '.git'))) {
    let metadata;
    try { metadata = git(root, 'log', '-1', '--no-show-signature', '--format=%ct %H'); }
    catch { /* A source copy can run without a usable Git installation. */ }
    if (metadata) {
      const version = commitVersion(metadata);
      const tracked = git(root, 'diff', 'HEAD', '--name-only', '--no-renames', '--ignore-submodules=dirty', '-z', '--');
      const untracked = git(root, 'ls-files', '--others', '--exclude-standard', '-z');
      const changed = (tracked + untracked).split('\0').filter(Boolean);
      return changed.length ? version + '-dev.' + await fingerprint(root, changed) : version;
    }
  }
  if (/^\d+ [0-9a-f]+$/.test(archiveCommit)) return commitVersion(archiveCommit);

  // A plain folder copy has no commit metadata. Identify the installed runtime.
  const files = fs.readdirSync(root).filter(name => /\.(mjs|py|exe)$/.test(name));
  for (const entry of fs.readdirSync(path.join(root, 'web'), {withFileTypes: true})) {
    if (entry.isFile()) files.push('web/' + entry.name);
  }
  return '0.0.0-local.' + await fingerprint(root, files);
}
