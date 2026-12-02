import { Flex, Spin } from 'antd';
import { lazy, Suspense, type ComponentProps } from 'react';

// Bộ dựng tệp Word chỉ tải khi mở một văn bản Word.
const DocxViewer = lazy(() => import('./DocxViewer').then(module => ({ default: module.DocxViewer })));

export function LazyDocxViewer(props: ComponentProps<typeof DocxViewer>) {
  return (
    <Suspense
      fallback={
        <Flex justify="center" align="center" style={{ height: '100%', minHeight: 240 }}>
          <Spin description="Đang mở bản gốc…" />
        </Flex>
      }
    >
      <DocxViewer {...props} />
    </Suspense>
  );
}
