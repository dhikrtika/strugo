import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

import { type EnvResult } from '../config/env';
import {
  type ManualFallbackReason,
  type ReceiptFlowState,
} from '../hooks/useReceiptShareFlow';
import {
  type CreateManualExpensePayload,
  type ManualExpenseRecord,
} from '../services/expenseApi';
import {
  colors,
  elevation,
  layout,
  radii,
  spacing,
  tabularNumsStyle,
  typography,
} from '../theme/tokens';
import { formatIndonesianDate, formatRupiah } from '../utils/date';
import { ReceiptShareView } from './ReceiptShareView';

interface HomeScreenProps {
  readonly envResult: EnvResult;
  readonly receiptState?: ReceiptFlowState;
  readonly queuedReceiptNotice?: string | null;
  readonly pendingManualExpense?: CreateManualExpensePayload | null;
  readonly pendingStorageError?: string | null;
  readonly isPendingStorageLoading?: boolean;
  readonly lastSavedManualExpense?: ManualExpenseRecord | null;
  readonly isSigningOut?: boolean;
  readonly onSignOut?: () => void;
  readonly onConfirmDuplicate?: (flowId: number) => void;
  readonly onCancelDuplicate?: (flowId: number) => void;
  readonly onRetryReceipt?: (flowId: number) => void;
  readonly onDismissReceipt?: () => void;
  readonly onManualInputPress?: (
    reason: ManualFallbackReason,
    message?: string
  ) => boolean;
  readonly onOpenManualExpense?: () => void;
  readonly onResumePendingManualExpense?: () => void;
  readonly onRetryLoadPendingManualExpense?: () => void;
  readonly onDismissManualSaved?: () => void;
}

const NOOP = () => undefined;

export function HomeScreen({
  envResult,
  receiptState = { status: 'idle' },
  queuedReceiptNotice = null,
  pendingManualExpense = null,
  pendingStorageError = null,
  isPendingStorageLoading = false,
  lastSavedManualExpense = null,
  isSigningOut = false,
  onSignOut,
  onConfirmDuplicate = NOOP,
  onCancelDuplicate = NOOP,
  onRetryReceipt = NOOP,
  onDismissReceipt = NOOP,
  onManualInputPress,
  onOpenManualExpense,
  onResumePendingManualExpense,
  onRetryLoadPendingManualExpense,
  onDismissManualSaved,
}: HomeScreenProps) {
  const [isLogoutConfirmVisible, setIsLogoutConfirmVisible] = useState(false);
  const insets = useSafeAreaInsets();

  const handleConfirmLogout = () => {
    setIsLogoutConfirmVisible(false);
    onSignOut?.();
  };

  const hasPendingOrStorageWarning =
    isPendingStorageLoading ||
    pendingManualExpense !== null ||
    pendingStorageError !== null;

  const hasPrimaryCardVisible =
    (pendingManualExpense !== null || pendingStorageError !== null) &&
    !isLogoutConfirmVisible &&
    receiptState.status === 'idle';

  const isManualFabDisabled = pendingStorageError !== null;

  const showFloatingManualCta =
    Boolean(onOpenManualExpense) &&
    !isSigningOut &&
    !isLogoutConfirmVisible &&
    receiptState.status === 'idle';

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

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        testID="home-screen"
      >
        <Text style={styles.subtitle}>
          Catat pengeluaran QRIS dan pantau sisa anggaran bulan ini.
        </Text>

        {isLogoutConfirmVisible ? (
          <View style={styles.confirmSheet} testID="logout-confirm-sheet">
            <Text style={styles.confirmTitle}>Keluar dari Strugo?</Text>
            <Text
              style={styles.confirmDescription}
              testID="logout-confirm-description"
            >
              {hasPendingOrStorageWarning
                ? 'Sesi di HP ini akan dihapus, termasuk catatan manual yang belum pasti tersimpan. Kamu perlu masuk lagi dengan Google untuk mencatat pengeluaran.'
                : 'Sesi di HP ini akan dihapus. Kamu perlu masuk lagi dengan Google untuk mencatat pengeluaran.'}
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
        ) : (
          <>
            {pendingStorageError ? (
              <View
                accessibilityRole="alert"
                style={styles.pendingStorageErrorCard}
                testID="home-pending-storage-error-card"
              >
                <View style={styles.pendingCardInner}>
                  <View style={styles.pillDanger}>
                    <View style={styles.dangerDot} />
                    <Text style={styles.pillDangerText}>
                      Gagal memuat catatan
                    </Text>
                  </View>

                  <Text style={styles.pendingDescription}>
                    {pendingStorageError}
                  </Text>
                </View>

                <Pressable
                  accessibilityLabel="Coba lagi muat catatan tertunda"
                  accessibilityRole="button"
                  onPress={onRetryLoadPendingManualExpense}
                  style={({ pressed }) => [
                    styles.buttonBase,
                    pressed
                      ? styles.primaryButtonPressed
                      : styles.primaryButton,
                  ]}
                  testID="home-pending-storage-retry-button"
                >
                  <Text style={styles.primaryButtonText}>Coba lagi</Text>
                </Pressable>
              </View>
            ) : null}

            {receiptState.status !== 'idle' ? (
              <ReceiptShareView
                state={receiptState}
                isSubmitting={receiptState.status === 'submitting'}
                manualInputDisabled={pendingStorageError !== null}
                queuedReceiptNotice={queuedReceiptNotice}
                onConfirmDuplicate={onConfirmDuplicate}
                onCancelDuplicate={onCancelDuplicate}
                onRetry={onRetryReceipt}
                onDismiss={onDismissReceipt}
                onManualInputPress={onManualInputPress}
              />
            ) : (
              <>
                {queuedReceiptNotice ? (
                  <View
                    accessibilityRole="alert"
                    style={styles.idleShareNotice}
                    testID="home-queued-share-notice"
                  >
                    <Text style={styles.idleShareNoticeText}>
                      {queuedReceiptNotice}
                    </Text>
                  </View>
                ) : null}

                {!pendingStorageError && pendingManualExpense ? (
                  <View
                    style={styles.pendingManualCard}
                    testID="home-pending-manual-card"
                  >
                    <View style={styles.pendingCardInner}>
                      <View style={styles.pillWarning}>
                        <View style={styles.warningDot} />
                        <Text style={styles.pillWarningText}>
                          Menunggu dikirim
                        </Text>
                      </View>

                      <Text
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                        numberOfLines={1}
                        style={styles.savedAmount}
                        testID="home-pending-manual-amount"
                      >
                        {formatRupiah(pendingManualExpense.amount)}
                      </Text>

                      <View style={styles.savedDetailList}>
                        <View style={styles.savedDetailRow}>
                          <Text style={styles.savedRowLabel}>Toko</Text>
                          <Text
                            numberOfLines={1}
                            style={styles.savedRowValue}
                            testID="home-pending-manual-merchant"
                          >
                            {pendingManualExpense.merchant}
                          </Text>
                        </View>

                        <View style={styles.hairlineDivider} />

                        <View style={styles.savedDetailRow}>
                          <Text style={styles.savedRowLabel}>Tanggal</Text>
                          <Text
                            style={styles.savedRowDate}
                            testID="home-pending-manual-date"
                          >
                            {formatIndonesianDate(pendingManualExpense.spent_on)}
                          </Text>
                        </View>
                      </View>

                      <Text style={styles.pendingDescription}>
                        Catatan ini belum pasti tersimpan ke server. Lanjutkan
                        agar tidak terjadi data ganda.
                      </Text>
                    </View>

                    <Pressable
                      accessibilityRole="button"
                      onPress={
                        onResumePendingManualExpense ?? onOpenManualExpense
                      }
                      style={({ pressed }) => [
                        styles.buttonBase,
                        pressed
                          ? styles.primaryButtonPressed
                          : styles.primaryButton,
                      ]}
                      testID="home-resume-pending-manual-button"
                    >
                      <Text style={styles.primaryButtonText}>
                        Lanjutkan simpan
                      </Text>
                    </Pressable>
                  </View>
                ) : null}

                {lastSavedManualExpense ? (
                  <View
                    style={styles.savedManualCard}
                    testID="manual-expense-saved-card"
                  >
                    <View style={styles.savedHeaderRow}>
                      <View style={styles.pillHealthy}>
                        <View style={styles.healthyDot} />
                        <Text style={styles.pillHealthyText}>Tersimpan</Text>
                      </View>

                      {onDismissManualSaved ? (
                        <Pressable
                          accessibilityLabel="Tutup ringkasan tersimpan"
                          accessibilityRole="button"
                          onPress={onDismissManualSaved}
                          style={({ pressed }) => [
                            styles.dismissButton,
                            pressed ? styles.dismissButtonPressed : undefined,
                          ]}
                          testID="manual-saved-dismiss-button"
                        >
                          <Text style={styles.dismissButtonText}>Tutup</Text>
                        </Pressable>
                      ) : null}
                    </View>

                    <Text style={styles.savedTitle}>Pengeluaran tercatat</Text>

                    <Text
                      adjustsFontSizeToFit
                      minimumFontScale={0.75}
                      numberOfLines={1}
                      style={styles.savedAmount}
                      testID="manual-saved-amount"
                    >
                      {formatRupiah(lastSavedManualExpense.amount)}
                    </Text>

                    <View style={styles.savedDetailList}>
                      <View style={styles.savedDetailRow}>
                        <Text style={styles.savedRowLabel}>Toko</Text>
                        <Text
                          numberOfLines={1}
                          style={styles.savedRowValue}
                          testID="manual-saved-merchant"
                        >
                          {lastSavedManualExpense.merchant}
                        </Text>
                      </View>

                      <View style={styles.hairlineDivider} />

                      <View style={styles.savedDetailRow}>
                        <Text style={styles.savedRowLabel}>Tanggal</Text>
                        <Text
                          style={styles.savedRowDate}
                          testID="manual-saved-date"
                        >
                          {formatIndonesianDate(
                            lastSavedManualExpense.spent_on
                          )}
                        </Text>
                      </View>
                    </View>
                  </View>
                ) : null}

                <View
                  style={[
                    styles.card,
                    envResult.ok ? styles.cardReady : styles.cardError,
                  ]}
                >
                  <Text
                    style={
                      envResult.ok ? styles.cardLabel : styles.cardErrorLabel
                    }
                  >
                    {envResult.ok
                      ? 'Alamat server'
                      : 'Konfigurasi belum lengkap'}
                  </Text>
                  <Text
                    style={
                      envResult.ok ? styles.cardValue : styles.cardErrorText
                    }
                    testID="api-url-status"
                  >
                    {envResult.ok ? envResult.env.apiUrl : envResult.error}
                  </Text>
                </View>

                <View style={[styles.card, styles.cardReady, styles.guideCard]}>
                  <Text style={styles.cardLabel}>Bagikan struk QRIS</Text>
                  <Text style={styles.guideText}>
                    Pilih Bagikan pada gambar struk pembayaran di HP lalu pilih
                    Strugo. Gambar struk tetap di HP kamu dan tidak pernah
                    dikirim ke server.
                  </Text>
                </View>
              </>
            )}
          </>
        )}
      </ScrollView>

      {showFloatingManualCta ? (
        <Pressable
          accessibilityLabel="Catat pengeluaran manual"
          accessibilityRole="button"
          accessibilityState={{ disabled: isManualFabDisabled }}
          disabled={isManualFabDisabled}
          onPress={onOpenManualExpense}
          style={({ pressed }) => [
            styles.floatingCtaBase,
            { bottom: insets.bottom + spacing.lg },
            isManualFabDisabled
              ? styles.floatingCtaDisabled
              : hasPrimaryCardVisible
                ? pressed
                  ? styles.floatingCtaSecondaryPressed
                  : styles.floatingCtaSecondary
                : pressed
                  ? styles.floatingCtaPrimaryPressed
                  : styles.floatingCtaPrimary,
          ]}
          testID="home-manual-expense-fab"
        >
          <Text
            style={
              isManualFabDisabled
                ? styles.floatingCtaDisabledText
                : hasPrimaryCardVisible
                  ? styles.floatingCtaSecondaryText
                  : styles.floatingCtaPrimaryText
            }
          >
            + Catat manual
          </Text>
        </Pressable>
      ) : null}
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
  scrollContent: {
    flexGrow: 1,
    paddingTop: spacing.xs,
    paddingHorizontal: layout.screenMargin,
    paddingBottom: layout.scrollBottomClearance,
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
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutButtonPressed: {
    backgroundColor: colors.surfaceSubtle,
  },
  logoutButtonText: {
    ...typography.bodyStrong,
    color: colors.textSecondary,
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
    marginBottom: spacing.xl,
  },
  idleShareNotice: {
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.infoBorder,
    backgroundColor: colors.infoSurface,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  idleShareNoticeText: {
    ...typography.body,
    color: colors.infoText,
  },
  pendingStorageErrorCard: {
    borderRadius: radii.card,
    borderWidth: layout.hairline,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.surface,
    padding: spacing.sm,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  pendingManualCard: {
    borderRadius: radii.card,
    borderWidth: layout.hairline,
    borderColor: colors.warningBorder,
    backgroundColor: colors.surface,
    padding: spacing.sm,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  pendingCardInner: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
  },
  pillDanger: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: layout.hairline,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.dangerSurface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    marginBottom: spacing.sm,
  },
  dangerDot: {
    width: spacing.sm,
    height: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.dangerSolid,
  },
  pillDangerText: {
    ...typography.caption,
    color: colors.dangerText,
  },
  pillWarning: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: layout.hairline,
    borderColor: colors.warningBorder,
    backgroundColor: colors.warningSurface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    marginBottom: spacing.sm,
  },
  warningDot: {
    width: spacing.sm,
    height: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.warningSolid,
  },
  pillWarningText: {
    ...typography.caption,
    color: colors.warningText,
  },
  pendingDescription: {
    ...typography.body,
    color: colors.textSecondary,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  savedManualCard: {
    borderRadius: radii.card,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  savedHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  pillHealthy: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.accentSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  healthyDot: {
    width: spacing.sm,
    height: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.healthySolid,
  },
  pillHealthyText: {
    ...typography.caption,
    color: colors.accentText,
  },
  dismissButton: {
    minHeight: layout.touchMin,
    minWidth: layout.touchMin,
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissButtonPressed: {
    backgroundColor: colors.surfaceSubtle,
  },
  dismissButtonText: {
    ...typography.bodyStrong,
    color: colors.textSecondary,
  },
  savedTitle: {
    ...typography.sectionTitle,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  savedAmount: {
    ...typography.heroAmount,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  savedDetailList: {
    borderTopWidth: layout.hairline,
    borderColor: colors.borderSubtle,
  },
  savedDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  hairlineDivider: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
  },
  savedRowLabel: {
    ...typography.label,
    color: colors.textSecondary,
  },
  savedRowValue: {
    ...typography.bodyStrong,
    color: colors.textPrimary,
    flexShrink: 1,
    textAlign: 'right',
  },
  savedRowDate: {
    ...typography.bodyStrong,
    ...tabularNumsStyle,
    color: colors.textPrimary,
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
  primaryButton: {
    backgroundColor: colors.accentPrimary,
  },
  primaryButtonPressed: {
    backgroundColor: colors.accentPressed,
  },
  primaryButtonText: {
    ...typography.bodyStrong,
    color: colors.textInverse,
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
  floatingCtaBase: {
    position: 'absolute',
    right: layout.screenMargin,
    minHeight: layout.buttonHeight,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.floating,
  },
  floatingCtaPrimary: {
    backgroundColor: colors.accentPrimary,
  },
  floatingCtaPrimaryPressed: {
    backgroundColor: colors.accentPressed,
  },
  floatingCtaPrimaryText: {
    ...typography.bodyStrong,
    color: colors.textInverse,
  },
  floatingCtaSecondary: {
    backgroundColor: colors.surface,
    borderWidth: layout.hairline,
    borderColor: colors.borderStrong,
  },
  floatingCtaSecondaryPressed: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: layout.hairline,
    borderColor: colors.borderStrong,
  },
  floatingCtaSecondaryText: {
    ...typography.bodyStrong,
    color: colors.textPrimary,
  },
  floatingCtaDisabled: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
  },
  floatingCtaDisabledText: {
    ...typography.bodyStrong,
    color: colors.textMuted,
  },
});
