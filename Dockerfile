FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
RUN npm ci --ignore-scripts && npm rebuild ffmpeg-static --ignore-scripts=false
# This site is public, so leave the trial fonts out of the deployed copy.
RUN sed -i '/@font-face/d' src/webchat.html src/chess.html
ENV WEBCHAT_HOST=0.0.0.0 WEBCHAT_LOCKDOWN=1
EXPOSE 8080
CMD ["sh", "-c", "test -f .env || npm run setup; exec node src/webchat.js"]
