FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=18780
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund --ignore-scripts && npm cache clean --force && install -d -m 700 -o node -g node /data
COPY catalog/keywords.json catalog/suggestions.json catalog/
COPY catalog/themes/*.json catalog/themes/
COPY catalog/logos/ catalog/logos/
COPY docs/originals.md docs/logos.md docs/
COPY catalog/icons256/*.png catalog/icons256/
COPY scripts/catalog*.mjs scripts/
COPY widget/alternatives.json widget/library-index.json widget/
COPY widget/alternatives/*.webp widget/alternatives/
COPY widget/library/*.json widget/library/
RUN chmod 644 widget/*.json widget/library/*.json && node scripts/catalog.mjs --public && node scripts/catalog-variants.mjs
COPY public/ public/
COPY app.mjs bridge.mjs studio-*.mjs library.mjs match.mjs nas.mjs picker.mjs sheets.mjs sunpanel.mjs LICENSE ./
ENV MARKET_REPO=xudong7587/Icon-themes
USER node
EXPOSE 18780
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:18780/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","app.mjs"]
