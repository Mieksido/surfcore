"""Build a local clean SurfCore ZIP. Only the caller chooses when to publish it."""
import argparse
import hashlib
import json
import os
from release_zip import build_epoch, write_entry
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def build(output_dir, sync_client=False):
    epoch = build_epoch()
    manifest = json.loads((ROOT / 'package.json').read_text('utf8'))
    files = json.loads((ROOT / 'tools/core-release-files.json').read_text('utf8'))
    version_check = (
        "import { parseReleaseVersion } from './tools/core-updates.mjs';"
        "if (!parseReleaseVersion(process.argv[1])) throw Error('Invalid SurfCore release version');"
    )
    subprocess.run(['node', '--input-type=module', '-e', version_check, '--', manifest['version']], cwd=ROOT, check=True)
    target = output_dir / f"surfcore-clean-{manifest['version']}.zip"
    if target.exists():
        raise FileExistsError(target)
    with tempfile.TemporaryDirectory(prefix='surfcore-build-') as tmp:
        work = Path(tmp)
        for directory in ('ui/src', 'ui/art/butler', 'ui/art/octivia-paper', 'ui/art/video-shift', 'ui/art/video-background'):
            shutil.copytree(ROOT / directory, work / directory)
        for name in ('ui/build.mjs', 'ui/client.template.js', 'ui/version.json', 'package.json', 'tools/core-release-files.json',
                     'kernel/settings/reflex.js', 'kernel/settings/limits.js', 'kernel/memory/image-shape.js',
                     'docs/persona-core/capability-map.json', 'docs/persona-core/外接模块开发者公约.md'):
            dest = work / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, dest)
        subprocess.run(['node', 'ui/build.mjs', '--root', '.'], cwd=work, check=True,
                       env={**os.environ, 'SOURCE_DATE_EPOCH': str(epoch)})
        if sync_client:
            shutil.copyfile(work / 'client.js', ROOT / 'client.js')
        # Only advertise package entry points that are shipped.
        manifest.pop('files', None)
        manifest['scripts'] = {'start': 'node index.js'}
        (work / 'package.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+'\n', 'utf8')
        archive = work / target.name
        checksums = {}
        with zipfile.ZipFile(archive, 'x', zipfile.ZIP_DEFLATED) as zip_file:
            for name in files:
                src = (work if name in ('client.js', 'package.json') else ROOT) / name
                content = src.read_bytes()
                checksums[name] = hashlib.sha256(content).hexdigest()
                write_entry(zip_file, name, content, epoch)
            write_entry(zip_file, 'surfcore-release.json', json.dumps({
                'schema':'surfcore.clean-release/1', 'name':manifest['name'],
                'version':manifest['version'], 'files':checksums}, indent=2), epoch)
        with archive.open('rb') as source, target.open('xb') as dest:
            shutil.copyfileobj(source, dest)
    return target


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output_directory', type=Path)
    parser.add_argument('--sync-client', action='store_true', help='Use the packaged UI in the source checkout too')
    args = parser.parse_args()
    print(build(args.output_directory.resolve(strict=True), args.sync_client))
