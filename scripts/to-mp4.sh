#!/usr/bin/env bash
# Converts an exported .webm to an MP4 accepted by every platform. Needs FFmpeg.
# Usage: scripts/to-mp4.sh video.webm
set -eu
ffmpeg -i "$1" -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -r 30 -c:a aac -b:a 160k -movflags +faststart "${1%.*}.mp4"
