"""Fetch pinned public artifacts in the image build. The service is offline at runtime."""
from hashlib import sha256
from pathlib import Path
from time import sleep
from urllib.request import urlopen


def model(repo, revision, folder, files):
    for filename, expected in files.items():
        dest = Path(folder, filename)
        dest.parent.mkdir(parents=True, exist_ok=True)
        for attempt in range(3):
            try:
                digest = sha256()
                url = f'https://huggingface.co/{repo}/resolve/{revision}/{filename}'
                with urlopen(url, timeout=120) as remote, dest.open('wb') as out:
                    while chunk := remote.read(1024 * 1024):
                        digest.update(chunk)
                        out.write(chunk)
                if expected and digest.hexdigest() != expected:
                    raise RuntimeError('Weight checksum mismatch')
                break
            except Exception:
                if attempt == 2:
                    raise
                sleep(3)
    print('Verified', repo, flush=True)


model('microsoft/deberta-v3-small', 'a36c739020e01763fe789b4b85e2df55d6180012',
      'microsoft/deberta-v3-small', dict.fromkeys(['config.json', 'spm.model', 'tokenizer_config.json']))
model('urchade/gliner_small-v2.1', '4e091416cf7c3481db542c2a3d26156916f3a47f',
      'extract', {'gliner_config.json': None,
                  'pytorch_model.bin': '1d4e83e4e4ae4ae0a4fbc81a32ee6de480fb341650d73e808088bb2800312de4'})
model('onnx-community/bge-reranker-v2-m3-ONNX', '6f5ff65298512715a1e669753bc754d2bc8f367b',
      'rank', {'config.json': None, 'special_tokens_map.json': None, 'tokenizer.json': None,
               'tokenizer_config.json': None,
               'onnx/model_int8.onnx': '912fc1215c2dbff6499700534bd8d31253af01573861abbfc43afd1fab6cce5d'})
model('unsloth/Qwen3.5-4B-GGUF', 'e87f176479d0855a907a41277aca2f8ee7a09523',
      'qwen', {'Qwen3.5-4B-Q4_K_M.gguf': '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4'})
