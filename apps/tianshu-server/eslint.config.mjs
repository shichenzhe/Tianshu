// @ts-check
import eslint from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // generated prisma client 产物为本地生成、不入库（.gitignore
    // src/generated/、src/relay-admin/generated、dist）——lint 不扫
    // （未 ignore 时 ~663 errors 假红，卫生批 T4 实测）
    ignores: [
      'eslint.config.mjs',
      'dist/**',
      'src/generated/**',
      'src/relay-admin/generated/**',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  eslintPluginPrettierRecommended,
  {
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      sourceType: 'commonjs',
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-floating-promises': 'warn',
      '@typescript-eslint/no-unsafe-argument': 'warn',
      '@typescript-eslint/no-unsafe-member-access': 'warn',
      '@typescript-eslint/no-unsafe-assignment': 'warn',
      'prettier/prettier': [
        'error',
        { endOfLine: 'auto', trailingComma: 'all' },
      ],
    },
  },
  {
    // LD 批（typed-lint 豁免清偿，台账 P2-2）：测试面两条规则关掉——
    // require-await 在测试里只抓得到「为对齐签名写成 async 而体内无 await」
    // 的桩回调，没有上游建议，关掉是本批的判断；unbound-method 针对 mock
    // 断言里直接引用端口方法，typescript-eslint 的规则说明与
    // eslint-plugin-testing-library 的推荐配置都建议在 Jest 测试里关掉。
    // 两条在测试里都只有噪音。原先六份 spec 各自的文件级豁免由此撤掉。
    files: ['test/**/*.ts'],
    rules: {
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/unbound-method': 'off',
    },
  },
);
