// ESLint 9 ใช้ flat config — .eslintrc.js แบบเดิมไม่ถูกอ่านอีกแล้ว
// (repo เดิมมี eslint ^9 ใน package.json แต่ยังเหลือ .eslintrc.js อยู่ คำสั่ง lint จึงพังมาตลอด)
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';

export default tseslint.config(
  {
    // src/generated เป็นโค้ดที่ prisma generate สร้างให้ ไม่ต้อง lint
    ignores: ['dist', 'node_modules', 'coverage', 'src/generated', 'eslint.config.mjs'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  eslintPluginPrettierRecommended,
  {
    languageOptions: {
      globals: { ...globals.node, ...globals.jest },
      parserOptions: { sourceType: 'commonjs' },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    },
  },
);
