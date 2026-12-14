"""Run before Gradle with Python 3 and soundfile. The optional APK is checked byte-for-byte."""
from pathlib import Path
import sys, json, hashlib, zipfile
import soundfile as sf
import numpy as np

root = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
approved = json.loads(Path(__file__).with_name('approved.json').read_bytes())
def unique(pairs):
    assert len(pairs) == len(dict(pairs)), 'Duplicate JSON key'
    return dict(pairs)
def fetch(name):
    b = (root/name).read_bytes()
    assert hashlib.sha256(b).hexdigest() == approved[name], name
    if apk:
        assert apk.read('assets/'+name) == b
        if name.endswith('.ogg'):
            assert apk.getinfo('assets/'+name).compress_type == zipfile.ZIP_STORED
    return b
apk = zipfile.ZipFile(sys.argv[1]) if len(sys.argv)>1 else None
manifest = json.loads(fetch('pronunciation.json'),object_pairs_hook=unique)
mapping = manifest['sense_to_pronunciation']
paths = manifest['pronunciations']
rows = [s for file in sorted((root/'curriculum').glob('*.json')) for s in json.loads(fetch(file.relative_to(root).as_posix()))['senses']]
assert len(rows)==len(mapping)==1000 and {s['sense_id'] for s in rows}==set(mapping)
assert set(paths)==set(mapping.values()) and len(paths)==len(set(paths.values()))==971
assert set(paths.values())=={p.relative_to(root).as_posix() for p in (root/'pronunciation').glob('*.ogg')}
for path in paths.values():
    fetch(path)
    with sf.SoundFile(root/path) as f:
        assert (f.format,f.subtype,f.channels,f.samplerate)==('OGG','VORBIS',1,24000)
        samples=f.read()
        assert len(samples)==len(f) and .15<len(samples)/24000<3
        assert np.isfinite(samples).all() and np.mean(samples**2)>1e-5 and np.max(abs(samples))<.999
for word,count in [('permit',2),('address',2),('document',2),('issue',1),('present',1)]:
    assert len({mapping[s['sense_id']] for s in rows if s['lemma']==word})==count
forms=[r for r in rows if r.get('word_form_available')]
matched=[r for r in forms if r['word_form']['options'][r['word_form']['answer_index']]==r['lemma']]
print(f'{len(mapping)} senses, {len(paths)} verified Vorbis clips, {len(matched)}/{len(forms)} matching forms, APK={apk is not None}')
