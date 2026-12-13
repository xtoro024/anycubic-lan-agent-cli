FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive LC_ALL=C
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgtk-3-0t64 libwebkit2gtk-4.1-0 libopengl0 libegl1 libgl1 libglx0 libsecret-1-0 libsoup-3.0-0 \
    libwayland-egl1 libxkbcommon0 libsm6 libice6 libgstreamer1.0-0 libgstreamer-plugins-base1.0-0 \
    xvfb xauth ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /work
