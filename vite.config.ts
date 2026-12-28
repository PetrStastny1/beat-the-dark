import { type Plugin, defineConfig } from 'vite';

const { VITE_PLATFORM: platform, VITE_CRAZYGAMES_LAUNCH: launch } = process.env;

/** Texts only an ad build shows, and the Czech table on an English-only site, stay out of builds that cannot use them. */
const trimTexts: Plugin = {
  name: 'trim-texts',
  enforce: 'pre',
  transform(code, id) {
    if (!/\/i18n\/(en|cs)\.json$/.test(id) || !platform || platform === 'local' || launch === 'full') return null;
    if (platform === 'coolmath' && id.endsWith('cs.json')) return '{}';
    const table = JSON.parse(code) as Record<string, unknown>;
    delete table.watchAd;
    delete table.noHintsBodyAds;
    return JSON.stringify(table);
  },
};

// Relative paths: CrazyGames serves the build from its own folder.
export default defineConfig({
  base: './',
  plugins: [trimTexts],
  build: { target: 'es2022', assetsInlineLimit: 0, reportCompressedSize: false },
});
