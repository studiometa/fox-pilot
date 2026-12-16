// web-ext reads this file when it runs in packages/extension (local builds and
// the Release workflow). Paths are relative to this directory.
export default {
  sourceDir: 'src',
  artifactsDir: 'web-ext-artifacts',
  ignoreFiles: ['**/*.test.ts', '**/*.test.js'],
};
