#!/usr/bin/env python3
"""Generate local mio MP3s or verify the published catalog (FFmpeg required)."""
import argparse
from array import array
import json
import math
from pathlib import Path
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
MANIFEST = PUBLIC / 'audio' / 'manifest.json'
RATE = 24000


def catalog():
    countries = json.loads((ROOT / 'src/data/countries.json').read_text())
    quiz = json.loads((ROOT / 'src/data/quiz.json').read_text())
    world = json.loads((ROOT / 'src/data/world.json').read_text())
    ids = [shape['id'] for shape in world['objects']['countries']['geometries']]
    if len(ids) != len(set(ids)) or set(ids) != set(countries):
        raise ValueError('Map and country label coverage mismatch')
    if not set(quiz) <= set(ids) or any(not countries[id_]['flag'] for id_ in quiz):
        raise ValueError('Quiz targets must be mapped regions with flags')
    entries = {}

    def add(key, text, country_id=None, spoken=None, fanfare=False):
        entries[key] = dict(countryId=country_id, text=text, spoken=spoken or text,
                            file=f'audio/{key}.mp3', fanfare=fanfare)

    for id_, country in countries.items():
        name, city, label = (country[k] for k in ('name', 'capital', 'cityLabel'))
        if city:
            spoken_label = '首都は' if label == 'しゅと' else '中心の町は'
            # The local Yomi checkpoint fails on these hiragana spellings.
            spoken_name = {'SWZ': 'エスワティニ', 'TLS': '東ティモール', 'WLF': 'ウォリス・フツナ'}.get(id_, name)
            spoken_city = {'LIE': 'ファドゥーツ', 'MEX': 'メキシコシティ', 'SWZ': 'ムババーネ',
                           'TLS': 'ディリ', 'WLF': 'マタウトゥ'}.get(id_, city)
            add(f'country-{id_}', f'{name}。{label}は {city}。', id_, f'{spoken_name}。{spoken_label}、{spoken_city}。')
        else:
            add(f'country-{id_}', f'{name}。', id_)
    for id_ in quiz:
        name = countries[id_]['name']
        add(f'find-{id_}', f'{name}は どこ？', id_, f'{name}は、どこ？')
    add('explore', 'じゆうに さわって、くにを みつけよう。')
    add('find', 'くにさがし。')
    add('flags', 'こっきクイズ。この こっきの くには どこ？')
    add('flag-question', 'この こっきの くには どこ？')
    add('correct', 'せいかい！ すごいね！', fanfare=True)
    add('wrong', 'ちがうよ、もういちど。')
    add('hint', 'ちがうよ。ひかっている ところを さわってね。')
    return {'voice': 'mio', 'clips': entries}


def ffmpeg(*args, pcm=None):
    return subprocess.run(['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1', *args],
                          input=pcm, stdout=subprocess.PIPE, check=True).stdout


def generate(model_root, manifest, missing_only=False):
    pending = [(key, clip) for key, clip in manifest['clips'].items()
               if not missing_only or not (PUBLIC / clip['file']).is_file()]
    if pending:
        synthesize(model_root, pending, manifest['voice'])
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    print(f'{len(pending)} generated; {len(manifest["clips"]) - len(pending)} reused', flush=True)


def synthesize(model_root, pending, voice):
    import numpy as np
    import torch
    from chibi_tts.infer import load, speak
    from chibi_tts.text import reader

    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    model = load(model_root / 'chibi-tts', device='cpu')
    yomi_dir = model_root / 'chibi-yomi'
    yomi = reader(yomi_dir, yomi_dir / 'words.tsv', device='cpu')
    if model.config.sample_rate != RATE:
        raise ValueError('Unexpected model sample rate')
    failed = []
    for key, clip in pending:
        try:
            wave, utterances = speak(model, yomi, clip['spoken'], voice, seed=0)
        except Exception as exc:
            failed.append(key)
            print(f'Synthesis failed: {key}: {clip["spoken"]}: {exc}', file=sys.stderr, flush=True)
            continue
        samples = wave.detach().cpu().numpy()
        if not utterances or samples.ndim != 1 or not len(samples) or not np.isfinite(samples).all():
            raise ValueError(f'Invalid synthesis: {key}')
        # Only trim excess silence near the ends of clips; retain pauses between words.
        voiced = np.flatnonzero(np.abs(samples) > 0.005)
        if not voiced.size:
            raise ValueError(f'Silent synthesis: {key}')
        samples = samples[max(0, voiced[0] - RATE // 20):voiced[-1] + RATE // 9]
        rms = np.sqrt(np.mean(samples ** 2))
        samples *= min(0.12 / rms, 0.82 / max(np.abs(samples)))
        if clip['fanfare']:
            # Original short bell fanfare, rendered offline in the same MP3 as the praise.
            chime = np.zeros(int(RATE * 0.77))
            for onset, hz, length in [(0., 523.25, .24), (.13, 698.46, .24), (.29, 880., .38), (.29, 659.25, .38)]:
                t = np.arange(int(RATE * length)) / RATE
                tone = (np.sin(2 * np.pi * hz * t) + .22 * np.sin(4 * np.pi * hz * t))
                tone *= np.minimum(1, t / .012) * np.maximum(0, 1 - t / length) ** 2
                i = int(onset * RATE)
                chime[i:i + len(t)] += .18 * tone
            samples = np.concatenate([chime, samples])
        path = PUBLIC / clip['file']
        tmp = path.with_suffix('.mp3.tmp')
        try:
            ffmpeg('-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', 'pipe:0',
                   '-c:a', 'libmp3lame', '-b:a', '48k', '-map_metadata', '-1', '-f', 'mp3', str(tmp),
                   pcm=samples.astype('<f4').tobytes())
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)
        print(key, flush=True)
    if failed:
        raise ValueError(f'Synthesis failed for: {", ".join(failed)}')


def verify(expected):
    if json.loads(MANIFEST.read_text()) != expected:
        raise ValueError('Manifest is out of sync with labels/questions')
    files = {PUBLIC / clip['file'] for clip in expected['clips'].values()}
    if files != set(MANIFEST.parent.glob('*.mp3')):
        raise ValueError(f'MP3 set differs: {files.symmetric_difference(MANIFEST.parent.glob("*.mp3"))}')

    def check(path):
        pcm = ffmpeg('-xerror', '-f', 'mp3', '-i', str(path), '-ac', '1', '-ar', str(RATE),
                     '-f', 'f32le', 'pipe:1')
        samples = array('f')
        samples.frombytes(pcm)
        if sys.byteorder != 'little':
            samples.byteswap()
        seconds = len(samples) / RATE
        if not 0.25 <= seconds <= 15 or not all(map(math.isfinite, samples)):
            raise ValueError(f'Invalid duration or data: {path} ({seconds}s)')
        rms = math.sqrt(sum(x * x for x in samples) / len(samples))
        if rms < 0.015 or max(map(abs, samples)) < 0.08:
            raise ValueError(f'Silent or too quiet: {path} (RMS {rms})')
        return seconds, rms

    with ThreadPoolExecutor(max_workers=4) as pool:
        durations, levels = zip(*pool.map(check, sorted(files)))
    count = sum(k.startswith('country-') for k in expected['clips'])
    print(f'{count} / {count} regions; {len(files)} decoded MP3s, {min(durations):.2f}–{max(durations):.2f}s, '
          f'RMS {min(levels):.3f}–{max(levels):.3f}, {sum(p.stat().st_size for p in files):,} bytes')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument('--verify', action='store_true')
    action.add_argument('--models', type=Path, help='directory containing chibi-tts/ and chibi-yomi/')
    parser.add_argument('--missing-only', action='store_true', help='keep existing MP3s; verify them after generation')
    args = parser.parse_args()
    if args.missing_only and not args.models:
        parser.error('--missing-only requires --models')
    expected = catalog()
    if args.models:
        MANIFEST.parent.mkdir(parents=True, exist_ok=True)
        generate(args.models, expected, args.missing_only)
    verify(expected)


if __name__ == '__main__':
    main()
