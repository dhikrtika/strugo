import { Easing, Platform, type TextStyle, type ViewStyle } from 'react-native';

export const lightColors = {
  canvas: '#F7F6F2',
  surface: '#FFFFFF',
  surfaceSubtle: '#EFECE6',
  borderSubtle: '#E5E1D8',
  borderStrong: '#8A8479',
  textPrimary: '#161614',
  textSecondary: '#525049',
  textMuted: '#6B685F',
  textInverse: '#FFFFFF',
  accentPrimary: '#0F6E56',
  accentPressed: '#0B5643',
  accentSubtle: '#E6F4EF',
  accentText: '#0A5240',
  healthySolid: '#0F6E56',
  warningSolid: '#B45309',
  warningText: '#854008',
  warningSurface: '#FEF3DC',
  warningBorder: '#F2C97D',
  dangerSolid: '#C22E2E',
  dangerPressed: '#9E2222',
  dangerText: '#9B1C1C',
  dangerSurface: '#FDECEC',
  dangerBorder: '#F4B8B8',
  infoText: '#1E4E79',
  infoSurface: '#EAF2FA',
  infoBorder: '#BDD6EE',
} as const;

export const darkColors = {
  canvas: '#121210',
  surface: '#1B1B18',
  surfaceSubtle: '#252521',
  borderSubtle: '#2E2D28',
  borderStrong: '#7A776E',
  textPrimary: '#F4F3EE',
  textSecondary: '#B8B5AC',
  textMuted: '#928F85',
  textInverse: '#121210',
  accentPrimary: '#2FB592',
  accentPressed: '#259678',
  accentSubtle: '#132B24',
  accentText: '#5BD3B2',
  healthySolid: '#2FB592',
  warningSolid: '#E5A032',
  warningText: '#F4BE61',
  warningSurface: '#2C2210',
  warningBorder: '#57411A',
  dangerSolid: '#E55353',
  dangerPressed: '#C93F3F',
  dangerText: '#F68B8B',
  dangerSurface: '#2E1616',
  dangerBorder: '#5B2727',
  infoText: '#8BC2F2',
  infoSurface: '#142333',
  infoBorder: '#254361',
} as const;

export type ColorTokens = {
  readonly [K in keyof typeof lightColors]: string;
};

export const colors: ColorTokens = lightColors;

const baseSansFont = Platform.select({
  ios: 'System',
  android: 'sans-serif',
  default: 'System',
});

export const fontFamily = {
  sans: baseSansFont,
  regular: baseSansFont,
  medium: baseSansFont,
  semibold: baseSansFont,
  bold: baseSansFont,
} as const;

export const tabularNumsStyle: TextStyle = {
  fontVariant: ['tabular-nums'],
};

export const typography = {
  heroAmount: {
    fontFamily: fontFamily.bold,
    fontSize: 34,
    lineHeight: 40,
    fontWeight: '700',
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
  },
  inputAmount: {
    fontFamily: fontFamily.bold,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    letterSpacing: -0.6,
    fontVariant: ['tabular-nums'],
  },
  screenTitle: {
    fontFamily: fontFamily.bold,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  sectionTitle: {
    fontFamily: fontFamily.semibold,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  body: {
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '400',
    letterSpacing: 0,
  },
  bodyStrong: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '600',
    letterSpacing: 0,
  },
  amountRow: {
    fontFamily: fontFamily.semibold,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    letterSpacing: -0.1,
    fontVariant: ['tabular-nums'],
  },
  label: {
    fontFamily: fontFamily.medium,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    letterSpacing: 0,
  },
  caption: {
    fontFamily: fontFamily.medium,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    letterSpacing: 0.2,
  },
} as const satisfies Record<string, TextStyle>;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radii = {
  sm: 8,
  control: 12,
  card: 20,
  sheet: 24,
  pill: 999,
} as const;

export const layout = {
  screenMargin: 16,
  touchMin: 48,
  buttonHeight: 52,
  inputHeight: 52,
  amountInputHeight: 60,
  listRowMinHeight: 60,
  hairline: 1,
  borderError: 1.5,
  borderFocus: 2,
  scrollBottomClearance: 96,
} as const;

export const elevation = {
  flat: {
    elevation: 0,
    shadowOpacity: 0,
  },
  sheet: {
    elevation: 3,
    shadowColor: lightColors.textPrimary,
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  floating: {
    elevation: 3,
    shadowColor: lightColors.textPrimary,
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
} as const satisfies Record<string, ViewStyle>;

export const motion = {
  durationFast: 150,
  durationNormal: 180,
  durationSheet: 220,
  easingBezier: [0.22, 1, 0.36, 1] as const,
  easing: Easing.bezier(0.22, 1, 0.36, 1),
} as const;
