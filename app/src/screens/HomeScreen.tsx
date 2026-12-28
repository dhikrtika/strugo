import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { type EnvResult } from '../config/env';
import {
  type ManualFallbackReason,
  type ReceiptFlowState,
} from '../hooks/useReceiptShareFlow';
import {
  colors,
  elevation,
  layout,
  radii,
  spacing,
  typography,
} from '../theme/tokens';
import { ReceiptShareView } from './ReceiptShareView';

interface HomeScreenProps {
  readonly envResult: EnvResult;
  readonly receiptState?: ReceiptFlowState;
  readonly isSigningOut?: boolean;
  readonly onSignOut?: () => void;
  readonly onConfirmDuplicate?: (flowId: number) => void;
  readonly onCancelDuplicate?: (flowId: number) => void;
  readonly onRetryReceipt?: (flowId: number) => void;
  readonly onDismissReceipt?: () => void;
  readonly onManualInputPress?: (reason: ManualFallbackReason) => void;
}

const NOOP = () => undefined;

export function HomeScreen({
  envResult,
  receiptState = { status: 'idle' },
  isSigningOut = false,
  onSignOut,
  onConfirmDuplicate = NOOP,
  onCancelDuplicate = NOOP,
  onRetryReceipt = NOOP,
  onDismissReceipt = NOOP,
  onManualInputPress,
}: HomeScreenProps) {
  const [isLogoutConfirmVisible, setIsLogoutConfirmVisible] = useState(false);

  const handleConfirmLogout = () => {
    setIsLogoutConfirmVisible(false);
    onSignOut?.();
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Strugo</Text>

        {onSignOut ? (
          <Pressable
            accessibilityLabel="Keluar dari akun"
            accessibilityRole="button"
            accessibilityState={{
              disabled: isSigningOut,
              busy: isSigningOut,
            }}
            disabled={isSigningOut}
            onPress={() => setIsLogoutConfirmVisible(true)}
            style={({ pressed }) => [
              styles.logoutButton,
              pressed || isSigningOut ? styles.logoutButtonPressed : undefined,
            ]}
            testID="logout-button"
          >
            <Text style={styles.logoutButtonText}>
              {isSigningOut ? 'Keluar...' : 'Keluar'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.container} testID="home-screen">
        <Text style={styles.subtitle}>
          Catat pengeluaran QRIS dan pantau sisa anggaran bulan ini.
        </Text>

        {isLogoutConfirmVisible ? (
          <View style={styles.confirmSheet} testID="logout-confirm-sheet">
            <Text style={styles.confirmTitle}>Keluar dari Strugo?</Text>
            <Text style={styles.confirmDescription}>
              Sesi di HP ini akan dihapus. Kamu perlu masuk lagi dengan Google
              untuk mencatat pengeluaran.
            </Text>

            <View style={styles.confirmButtonRow}>
              <Pressable
                accessibilityRole="button"
                disabled={isSigningOut}
                onPress={() => setIsLogoutConfirmVisible(false)}
                style={({ pressed }) => [
                  styles.buttonBase,
                  styles.buttonFlex,
                  pressed
                    ? styles.secondaryButtonPressed
                    : styles.secondaryButton,
                ]}
                testID="logout-cancel-button"
              >
                <Text style={styles.secondaryButtonText}>Batal</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityState={{
                  disabled: isSigningOut,
                  busy: isSigningOut,
                }}
                disabled={isSigningOut}
                onPress={handleConfirmLogout}
                style={({ pressed }) => [
                  styles.buttonBase,
                  styles.buttonFlex,
                  pressed || isSigningOut
                    ? styles.dangerButtonPressed
                    : styles.dangerButton,
                ]}
                testID="logout-confirm-button"
              >
                {isSigningOut ? (
                  <ActivityIndicator color={colors.textInverse} size="small" />
                ) : (
                  <Text style={styles.dangerButtonText}>Keluar</Text>
                )}
              </Pressable>
            </View>
          </View>
        ) : receiptState.status !== 'idle' ? (
          <ReceiptShareView
            state={receiptState}
            isSubmitting={receiptState.status === 'submitting'}
            onConfirmDuplicate={onConfirmDuplicate}
            onCancelDuplicate={onCancelDuplicate}
            onRetry={onRetryReceipt}
            onDismiss={onDismissReceipt}
            onManualInputPress={onManualInputPress}
          />
        ) : (
          <>
            <View
              style={[
                styles.card,
                envResult.ok ? styles.cardReady : styles.cardError,
              ]}
            >
              <Text
                style={envResult.ok ? styles.cardLabel : styles.cardErrorLabel}
              >
                {envResult.ok ? 'Alamat server' : 'Konfigurasi belum lengkap'}
              </Text>
              <Text
                style={envResult.ok ? styles.cardValue : styles.cardErrorText}
                testID="api-url-status"
              >
                {envResult.ok ? envResult.env.apiUrl : envResult.error}
              </Text>
            </View>

            <View style={[styles.card, styles.cardReady, styles.guideCard]}>
              <Text style={styles.cardLabel}>Bagikan struk QRIS</Text>
              <Text style={styles.guideText}>
                Pilih Bagikan pada gambar struk pembayaran di HP lalu pilih
                Strugo. Gambar struk tetap di HP kamu dan tidak pernah dikirim
                ke server.
              </Text>
            </View>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layout.screenMargin,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  container: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: layout.screenMargin,
  },
  title: {
    ...typography.screenTitle,
    color: colors.textPrimary,
  },
  logoutButton: {
    minHeight: layout.touchMin,
    minWidth: layout.touchMin,
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    borderWidth: layout.hairline,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutButtonPressed: {
    backgroundColor: colors.surfaceSubtle,
  },
  logoutButtonText: {
    ...typography.bodyStrong,
    color: colors.textPrimary,
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
    marginBottom: spacing.xl,
  },
  card: {
    borderRadius: radii.card,
    borderWidth: layout.hairline,
    padding: spacing.lg,
  },
  cardReady: {
    backgroundColor: colors.surface,
    borderColor: colors.borderSubtle,
  },
  cardError: {
    backgroundColor: colors.dangerSurface,
    borderColor: colors.dangerBorder,
  },
  guideCard: {
    marginTop: spacing.md,
  },
  cardLabel: {
    ...typography.caption,
    color: colors.textMuted,
    marginBottom: spacing.xs,
  },
  cardErrorLabel: {
    ...typography.caption,
    color: colors.dangerText,
    marginBottom: spacing.xs,
  },
  cardValue: {
    ...typography.bodyStrong,
    color: colors.textPrimary,
  },
  guideText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  cardErrorText: {
    ...typography.body,
    color: colors.dangerText,
  },
  confirmSheet: {
    borderRadius: radii.sheet,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
    padding: spacing.lg,
    ...elevation.sheet,
  },
  confirmTitle: {
    ...typography.sectionTitle,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  confirmDescription: {
    ...typography.body,
    color: colors.textSecondary,
    marginBottom: spacing.lg,
  },
  confirmButtonRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  buttonBase: {
    height: layout.buttonHeight,
    minHeight: layout.touchMin,
    minWidth: layout.touchMin,
    borderRadius: radii.control,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonFlex: {
    flex: 1,
  },
  secondaryButton: {
    borderWidth: layout.hairline,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  secondaryButtonPressed: {
    borderWidth: layout.hairline,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
  },
  secondaryButtonText: {
    ...typography.bodyStrong,
    color: colors.textPrimary,
  },
  dangerButton: {
    backgroundColor: colors.dangerSolid,
  },
  dangerButtonPressed: {
    backgroundColor: colors.dangerPressed,
  },
  dangerButtonText: {
    ...typography.bodyStrong,
    color: colors.textInverse,
  },
});
