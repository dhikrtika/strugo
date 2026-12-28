import {
  colors,
  darkColors,
  elevation,
  fontFamily,
  layout,
  lightColors,
  motion,
  radii,
  spacing,
  typography,
} from './tokens';

describe('Warm Ledger design tokens', () => {
  it('menyediakan semua token warna light dan dark yang serasi dengan Warm Ledger', () => {
    expect(colors).toBe(lightColors);
    expect(Object.keys(darkColors).sort()).toEqual(
      Object.keys(lightColors).sort()
    );

    expect(lightColors.canvas).toBe('#F7F6F2');
    expect(lightColors.surface).toBe('#FFFFFF');
    expect(lightColors.accentPrimary).toBe('#0F6E56');
    expect(lightColors.dangerSolid).toBe('#C22E2E');
    expect(lightColors.warningSolid).toBe('#B45309');
  });

  it('menjaga ritme spasi, radius konsentris, dan ukuran sentuh minimum', () => {
    expect(spacing).toEqual({
      xs: 4,
      sm: 8,
      md: 12,
      lg: 16,
      xl: 24,
      xxl: 32,
    });
    expect(radii).toEqual({
      sm: 8,
      control: 12,
      card: 20,
      sheet: 24,
      pill: 999,
    });
    expect(layout.touchMin).toBeGreaterThanOrEqual(48);
    expect(layout.buttonHeight).toBe(52);
    expect(layout.screenMargin).toBe(16);
  });

  it('menerapkan tabular-nums pada gaya angka dan bobot font minimal 400', () => {
    expect(typography.heroAmount.fontVariant).toEqual(['tabular-nums']);
    expect(typography.amountRow.fontVariant).toEqual(['tabular-nums']);
    expect(fontFamily.sans).toBeTruthy();

    for (const style of Object.values(typography)) {
      expect(Number(style.fontWeight)).toBeGreaterThanOrEqual(400);
    }

    expect(elevation.sheet.elevation).toBe(3);
    expect(motion.durationFast).toBe(150);
    expect(motion.durationSheet).toBe(220);
  });
});
