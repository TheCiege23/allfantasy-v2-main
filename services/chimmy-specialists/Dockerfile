FROM ghcr.io/ggml-org/llama.cpp:server
COPY --from=ghcr.io/astral-sh/uv:0.9.18 /uv /usr/local/bin/uv
WORKDIR /srv
ENV UV_PYTHON_INSTALL_DIR=/opt/py UV_NO_CACHE=1 UV_HTTP_TIMEOUT=180 UV_LINK_MODE=copy
RUN uv venv /opt/venv --python 3.11
ENV PATH=/opt/venv/bin:$PATH VIRTUAL_ENV=/opt/venv
RUN uv pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cpu
RUN uv pip install gliner==0.2.31 transformers==4.57.6 onnxruntime==1.23.2 protobuf==6.33.5 sentencepiece==0.2.1
COPY hydrate.py ./
RUN python hydrate.py
ENV TORCH_FORCE_WEIGHTS_ONLY_LOAD=1 HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false OMP_NUM_THREADS=2 MKL_NUM_THREADS=2
COPY server.py worker.py check.py ./
USER nobody
ENV HOME=/tmp LD_LIBRARY_PATH=/app
RUN python check.py
EXPOSE 8080
ENTRYPOINT ["python", "server.py"]
