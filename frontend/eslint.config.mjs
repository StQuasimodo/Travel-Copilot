import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

export default [
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    ignores: ['.next/**', 'node_modules/**', 'scripts/**'],
  },
  {
    rules: {
      /*
       * 关闭 react/no-unescaped-entities。
       *
       * 该规则针对的是英文直引号 “"” 与撇号 “'” —— 它们在 JSX 文本里容易与属性定界符
       * 混淆。但本项目的正文是中文，引号使用「」和弯引号，并且大量出现在解释性文案里
       * （如「收藏与行程库」「未设置」这类措辞）。这些字符不会与 JSX 语法冲突，
       * 逐个改成 &quot; / &ldquo; 只会让中文文案变得难以阅读和维护。
       *
       * 如果将来加入英文长文案，应改为在相关文件上局部启用该规则，而不是全局恢复。
       */
      'react/no-unescaped-entities': 'off',
    },
  },
];
