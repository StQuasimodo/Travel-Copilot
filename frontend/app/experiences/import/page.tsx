'use client';

import Link from 'next/link';
import { AppHeader } from '@/components/app-header';
import { ExtractImportPanel } from '@/components/experience/extract-import-panel';

export default function ExtractImportPage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
        <header className="space-y-3">
          <h1 className="text-xl font-semibold">网页、PDF 与图片资料提取</h1>
          <Link href="/experiences" className="text-sm text-brand">
            返回资料库
          </Link>
        </header>
        <ExtractImportPanel />
      </main>
    </>
  );
}
