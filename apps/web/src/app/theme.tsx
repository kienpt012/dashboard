import { App as AntApp, ConfigProvider, theme as antTheme, type ThemeConfig } from 'antd';
import viVN from 'antd/locale/vi_VN';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocality } from './locality';

export type ThemeChoice = 'light' | 'dark' | 'system';
const KEY = 'ioc_theme';
const FONT = "'Inter Variable', system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

function readChoice(): ThemeChoice {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'system' || value === 'dark' ? value : 'light';
  } catch {
    return 'light';
  }
}

const EXPOSED = [
  'colorPrimary',
  'colorPrimaryBg',
  'colorPrimaryBgHover',
  'colorPrimaryBorder',
  'colorPrimaryText',
  'colorText',
  'colorTextSecondary',
  'colorTextTertiary',
  'colorTextQuaternary',
  'colorBorder',
  'colorBorderSecondary',
  'colorBgContainer',
  'colorBgLayout',
  'colorBgElevated',
  'colorFillSecondary',
  'colorFillTertiary',
  'colorFillQuaternary',
  'colorSuccess',
  'colorSuccessBg',
  'colorWarning',
  'colorWarningBg',
  'colorError',
  'colorErrorBg',
  'colorInfo',
];

const media = () => window.matchMedia('(prefers-color-scheme: dark)');

type ThemeState = { choice: ThemeChoice; dark: boolean; setChoice: (choice: ThemeChoice) => void };
const ThemeContext = createContext<ThemeState>({ choice: 'system', dark: false, setChoice: () => undefined });

export const useThemeMode = () => useContext(ThemeContext);

/** Pha màu với trắng để màu chủ đạo đủ sáng trên nền tối. */
function lighten(hex: string, amount: number) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return hex;
  const value = parseInt(match[1], 16);
  const channel = (shift: number) => {
    const c = (value >> shift) & 255;
    return Math.round(c + (255 - c) * amount);
  };
  return `#${[16, 8, 0].map(shift => channel(shift).toString(16).padStart(2, '0')).join('')}`;
}

function tokens(dark: boolean, seed: string): ThemeConfig {
  const brand = seed.toLowerCase() === '#1d4ed8' ? '#265de5' : seed;
  const primary = dark ? lighten(brand, .38) : brand;
  const layout = dark ? '#0e1522' : '#f5f7fb';
  const surface = dark ? '#172133' : '#ffffff';
  const subtle = dark ? '#1d2a40' : '#f7f9fc';
  const line = dark ? '#2a394e' : '#e3e9f1';
  const secondary = dark ? '#b7c4da' : '#52637a';
  return {
    algorithm: dark ? antTheme.darkAlgorithm : antTheme.defaultAlgorithm,
    token: {
      colorPrimary: dark ? brand : primary,
      colorInfo: primary,
      colorLink: primary,
      colorPrimaryText: primary,
      colorPrimaryBg: dark ? '#1e3457' : '#edf3ff',
      colorSuccess: dark ? '#40c7ae' : '#0b927d',
      colorWarning: dark ? '#ffbf60' : '#c07505',
      colorError: dark ? '#fb858e' : '#d33e4c',
      fontFamily: FONT,
      fontSize: 14,
      fontWeightStrong: 620,
      borderRadius: 9,
      borderRadiusSM: 6,
      borderRadiusLG: 14,
      controlHeight: 36,
      controlHeightSM: 28,
      controlHeightLG: 44,
      colorBgLayout: layout,
      colorBgContainer: surface,
      colorBgElevated: dark ? '#1c293e' : '#ffffff',
      colorBorderSecondary: line,
      colorBorder: dark ? '#3c4c63' : '#d6deea',
      colorText: dark ? '#eef4ff' : '#17243b',
      colorTextSecondary: secondary,
      colorTextTertiary: dark ? '#a2b1cb' : '#687991',
      colorTextPlaceholder: dark ? '#9aaac4' : '#728096',
      boxShadowTertiary: dark ? '0 2px 4px #0001' : '0 2px 5px #1b3e7106',
      boxShadowSecondary: '0 12px 42px #1229571a, 0 2px 6px #1229570a',
      motionDurationMid: '0.16s',
      motionDurationSlow: '0.2s',
    },
    components: {
      Layout: {
        siderBg: surface, headerBg: surface, headerHeight: 64, headerPadding: '0 28px',
        bodyBg: layout, triggerBg: surface,
      },
      Button: {
        fontWeight: 550, defaultShadow: '0 1px 2px #12305b08',
        primaryShadow: '0 2px 4px #163b8c18', paddingInline: 14,
      },
      Card: { headerFontSize: 16, headerHeight: 54, paddingLG: 20 },
      Table: {
        headerBg: subtle, headerColor: secondary, headerSplitColor: 'transparent',
        headerSortActiveBg: subtle, headerSortHoverBg: dark ? '#25334a' : '#eef2f7',
        headerFilterHoverBg: line, bodySortBg: surface, rowHoverBg: dark ? '#20314c' : '#f5f8ff',
        cellPaddingBlock: 14, cellPaddingInline: 16, cellPaddingBlockSM: 10,
        cellPaddingInlineSM: 12, borderColor: line, headerBorderRadius: 0,
      },
      Tabs: { horizontalItemGutter: 28, itemSelectedColor: primary, itemHoverColor: primary, inkBarColor: primary },
      Descriptions: { labelBg: subtle },
      Statistic: { contentFontSize: 26, titleFontSize: 13 },
      Modal: { titleFontSize: 16 },
      Drawer: { footerPaddingBlock: 12 },
      Segmented: { itemSelectedBg: surface },
    },
  };
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>(readChoice);
  const [systemDark, setSystemDark] = useState(() => media().matches);
  const locality = useLocality();

  useEffect(() => {
    const query = media();
    const onChange = () => setSystemDark(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const dark = choice === 'dark' || (choice === 'system' && systemDark);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    root.style.colorScheme = dark ? 'dark' : 'light';
    root.style.background = dark ? '#0e1522' : '#f5f7fb';
  }, [dark]);

  const value = useMemo<ThemeState>(
    () => ({
      choice,
      dark,
      setChoice(next) {
        try {
          localStorage.setItem(KEY, next);
        } catch {
          /* trình duyệt chặn lưu trữ */
        }
        setChoiceState(next);
      },
    }),
    [choice, dark],
  );

  const config = useMemo(() => tokens(dark, locality.primaryColor || '#1d4ed8'), [dark, locality.primaryColor]);

  // Đưa các mã màu của Ant Design ra biến CSS toàn cục để phần tự vẽ (khung, biểu đồ, bản in) dùng chung.
  useLayoutEffect(() => {
    const token = antTheme.getDesignToken(config) as unknown as Record<string, string | number>;
    const style = document.documentElement.style;
    for (const key of EXPOSED) {
      const name = `--ioc-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
      style.setProperty(name, String(dark && key === 'colorPrimary' ? token.colorPrimaryText : token[key]));
    }
  }, [config]);

  return (
    <ThemeContext.Provider value={value}>
      <ConfigProvider locale={viVN} theme={config} componentSize="middle">
        <AntApp message={{ maxCount: 3 }} notification={{ placement: 'bottomRight' }}>
          {children}
        </AntApp>
      </ConfigProvider>
    </ThemeContext.Provider>
  );
}
