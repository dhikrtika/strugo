import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { type EnvResult } from '../config/env';
import { type AuthBanner } from '../hooks/useAuthSession';
import {
  colors,
  layout,
  radii,
  spacing,
  typography,
} from '../theme/tokens';

export interface LoginScreenProps {
  readonly envResult: EnvResult;
  readonly isSigningIn: boolean;
  readonly banner: AuthBanner | null;
  readonly authNotice?: string | null;
  readonly onSignInPress: () => void;
}

export function LoginScreen({
  envResult,
  isSigningIn,
  banner,
  authNotice = null,
  onSignInPress,
}: LoginScreenProps) {
  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container} testID="login-screen">
        <View style={styles.brandBlock}>
          <View style={styles.brandAccent} />
          <Text style={styles.wordmark}>Strugo</Text>
          <Text style={styles.subtitle}>
            Catat pengeluaran QRIS dan pantau sisa anggaran bulan ini.
          </Text>
        </View>

        {!envResult.ok ? (
          <View style={styles.dangerBanner} testID="login-config-banner">
            <Text style={styles.dangerBannerLabel}>
              Konfigurasi belum lengkap
            </Text>
            <Text style={styles.dangerBannerText} testID="api-url-status">
              {envResult.error}
            </Text>
          </View>
        ) : null}

        {banner?.kind === 'session_expired' ? (
          <View
            accessibilityRole="alert"
            style={styles.infoBanner}
            testID="login-session-expired-banner"
          >
            <Text style={styles.infoBannerText}>{banner.message}</Text>
          </View>
        ) : null}

        {banner?.kind === 'error' ? (
          <View
            accessibilityRole="alert"
            style={styles.dangerBanner}
            testID="login-error-banner"
          >
            <Text style={styles.dangerBannerText}>{banner.message}</Text>
          </View>
        ) : null}

        {authNotice ? (
          <View
            accessibilityRole="alert"
            style={styles.infoBanner}
            testID="receipt-auth-required"
          >
            <Text style={styles.infoBannerLabel}>Belum login</Text>
            <Text
              style={styles.infoBannerText}
              testID="auth-required-message"
            >
              {authNotice}
            </Text>
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: isSigningIn, busy: isSigningIn }}
          disabled={isSigningIn}
          onPress={onSignInPress}
          style={({ pressed }) => [
            styles.primaryButton,
            isSigningIn || pressed ? styles.primaryButtonPressed : undefined,
          ]}
          testID="google-sign-in-button"
        >
          {isSigningIn ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator color={colors.textInverse} size="small" />
              <Text style={styles.primaryButtonText}>Memproses masuk...</Text>
            </View>
          ) : (
            <Text style={styles.primaryButtonText}>Masuk dengan Google</Text>
          )}
        </Pressable>

        <Text style={styles.privacyNote} testID="login-privacy-note">
          Foto struk dibaca di HP dan tidak pernah dikirim ke server.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  container: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: layout.screenMargin,
  },
  brandBlock: {
    marginBottom: spacing.xl,
  },
  brandAccent: {
    width: spacing.xl,
    height: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.accentPrimary,
    marginBottom: spacing.md,
  },
  wordmark: {
    ...typography.screenTitle,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
  },
  infoBanner: {
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.infoBorder,
    backgroundColor: colors.infoSurface,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  infoBannerLabel: {
    ...typography.caption,
    color: colors.infoText,
    marginBottom: spacing.xs,
  },
  infoBannerText: {
    ...typography.body,
    color: colors.infoText,
  },
  dangerBanner: {
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.dangerSurface,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  dangerBannerLabel: {
    ...typography.caption,
    color: colors.dangerText,
    marginBottom: spacing.xs,
  },
  dangerBannerText: {
    ...typography.body,
    color: colors.dangerText,
  },
  primaryButton: {
    height: layout.buttonHeight,
    minHeight: layout.touchMin,
    minWidth: layout.touchMin,
    borderRadius: radii.control,
    backgroundColor: colors.accentPrimary,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonPressed: {
    backgroundColor: colors.accentPressed,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  primaryButtonText: {
    ...typography.bodyStrong,
    color: colors.textInverse,
  },
  privacyNote: {
    ...typography.label,
    color: colors.textMuted,
    marginTop: spacing.lg,
  },
});
