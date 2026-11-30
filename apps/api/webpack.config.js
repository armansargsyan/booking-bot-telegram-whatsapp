import { NxAppWebpackPlugin } from '@nx/webpack/app-plugin';
import nodeExternals from 'webpack-node-externals';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export default {
  // Emit a native ES module (dist/apps/api/main.js, loaded via "type": "module").
  experiments: { outputModule: true },
  output: {
    path: join(__dirname, '../../dist/apps/api'),
    clean: true,
    module: true,
    chunkFormat: 'module',
    library: { type: 'module' },
    ...(process.env.NODE_ENV !== 'production' && {
      devtoolModuleFilenameTemplate: '[absolute-resource-path]',
    }),
  },
  // Keep node_modules external, loaded with `import` rather than `require`.
  externalsType: 'module',
  externals: [
    nodeExternals({
      modulesDir: join(__dirname, '../../node_modules'),
      importType: 'module',
    }),
  ],
  plugins: [
    new NxAppWebpackPlugin({
      target: 'node',
      compiler: 'tsc',
      main: './src/main.ts',
      additionalEntryPoints: [
        // seed-demo.js: resets the demo barbershop (npx nx seed-demo api).
        { entryName: 'seed-demo', entryPath: './src/seed-demo.ts' },
        // grant-owner.js: npx nx grant-owner api -- <email>
        { entryName: 'grant-owner', entryPath: './src/grant-owner.ts' },
        // telegram-webhook.js / telegram-poll.js: see src/telegram/.
        {
          entryName: 'telegram-webhook',
          entryPath: './src/telegram-webhook.ts',
        },
        { entryName: 'telegram-poll', entryPath: './src/telegram-poll.ts' },
        // eval-intents.js: the live free-text eval (npx nx eval-intents api).
        { entryName: 'eval-intents', entryPath: './src/eval-intents.ts' },
      ],
      tsConfig: './tsconfig.app.json',
      assets: ['./src/assets'],
      optimization: false,
      outputHashing: 'none',
      generatePackageJson: true,
      sourceMap: true,
      // Externals are configured above (ESM imports instead of Nx's commonjs default).
      externalDependencies: 'none',
      mergeExternals: true,
    }),
  ],
};
