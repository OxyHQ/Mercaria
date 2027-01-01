/// <reference types="nativewind/types" />

// `@oxy.so/app-preset` ships `nativewind-theme` as plain JavaScript, without declarations.
declare module '@oxy.so/app-preset/nativewind-theme' {
  import type { ReactNode } from 'react';

  export function BloomNativeWindTheme(props: { children?: ReactNode }): ReactNode;
}
