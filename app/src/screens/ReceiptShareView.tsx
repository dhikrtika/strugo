import { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  type ManualFallbackReason,
  type ReceiptFlowState,
} from '../hooks/useReceiptShareFlow';
import { type ExpenseRecord } from '../services/strukApi';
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

type ActiveReceiptFlowState = Exclude<ReceiptFlowState, { status: 'idle' }>;

export interface ReceiptShareViewProps {
  readonly state: ActiveReceiptFlowState;
  readonly isSubmitting?: boolean;
  readonly manualInputDisabled?: boolean;
  readonly queuedReceiptNotice?: string | null;
  readonly onConfirmDuplicate: (flowId: number) => void;
  readonly onCancelDuplicate: (flowId: number) => void;
  readonly onRetry: (flowId: number) => void;
  readonly onDismiss: () => void;
  readonly onManualInputPress?: (
    reason: ManualFallbackReason,
    message?: string
  ) => boolean;
}

function QueuedReceiptBanner({
  message,
  isLastChild = false,
}: {
  readonly message: string;
  readonly isLastChild?: boolean;
}) {
  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.bannerInfo,
        isLastChild ? styles.queuedNoticeBannerLast : undefined,
      ]}
      testID="receipt-queued-share-notice"
    >
      <Text style={styles.bannerInfoText}>{message}</Text>
    </View>
  );
}

function ActionButton({
  accessibilityLabel,
  label,
  variant,
  onPress,
  testID,
  flex,
  disabled = false,
}: {
  readonly accessibilityLabel?: string;
  readonly label: string;
  readonly variant: 'primary' | 'secondary';
  readonly onPress: () => void;
  readonly testID: string;
  readonly flex?: boolean;
  readonly disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.buttonBase,
        flex ? styles.buttonFlex : undefined,
        variant === 'primary'
          ? disabled
            ? styles.primaryButtonDisabled
            : pressed
              ? styles.primaryButtonPressed
              : styles.primaryButton
          : disabled
            ? styles.secondaryButtonDisabled
            : pressed
              ? styles.secondaryButtonPressed
              : styles.secondaryButton,
      ]}
      testID={testID}
    >
      <Text
        style={
          variant === 'primary'
            ? disabled
              ? styles.primaryButtonTextDisabled
              : styles.primaryButtonText
            : disabled
              ? styles.secondaryButtonTextDisabled
              : styles.secondaryButtonText
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}

function ExpensePreviewBlock({
  expense,
  merchantTestId,
  amountTestId,
  dateTestId,
}: {
  readonly expense: ExpenseRecord;
  readonly merchantTestId: string;
  readonly amountTestId: string;
  readonly dateTestId: string;
}) {
  const hasMerchant = expense.merchant !== null;

  return (
    <View style={styles.previewBlock} testID="duplicate-preview">
      <View style={styles.previewRow}>
        <Text style={styles.rowLabel}>Toko</Text>
        <Text
          numberOfLines={1}
          style={hasMerchant ? styles.rowValue : styles.rowValueMuted}
          testID={merchantTestId}
        >
          {expense.merchant ?? 'Toko tidak terbaca'}
        </Text>
      </View>

      <View style={styles.hairlineDivider} />

      <View style={styles.previewRow}>
        <Text style={styles.rowLabel}>Nominal</Text>
        <Text style={styles.rowAmount} testID={amountTestId}>
          {formatRupiah(expense.amount)}
        </Text>
      </View>

      <View style={styles.hairlineDivider} />

      <View style={styles.previewRow}>
        <Text style={styles.rowLabel}>Tanggal</Text>
        <Text style={styles.rowDate} testID={dateTestId}>
          {formatIndonesianDate(expense.spent_on)}
        </Text>
      </View>
    </View>
  );
}

export function ReceiptShareView({
  state,
  isSubmitting = false,
  manualInputDisabled = false,
  queuedReceiptNotice = null,
  onConfirmDuplicate,
  onCancelDuplicate,
  onRetry,
  onDismiss,
  onManualInputPress,
}: ReceiptShareViewProps) {
  const buttonsDisabled = isSubmitting || state.status === 'submitting';
  const primaryActionVariant = manualInputDisabled ? 'secondary' : 'primary';
  const handledManualFallbackFlowIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (state.status !== 'manual_fallback') {
      handledManualFallbackFlowIdRef.current = null;
    } else if (handledManualFallbackFlowIdRef.current !== state.flowId) {
      handledManualFallbackFlowIdRef.current = null;
    }
  }, [state]);

  switch (state.status) {
    case 'reading_ocr':
      return (
        <View style={styles.sheet} testID="receipt-reading-ocr">
          <ActivityIndicator
            size="large"
            color={colors.accentPrimary}
            style={styles.spinner}
          />
          <Text style={styles.title}>Membaca struk di HP...</Text>
          <Text style={styles.description}>
            Gambar struk tetap di HP kamu.
          </Text>
          {queuedReceiptNotice ? (
            <QueuedReceiptBanner isLastChild message={queuedReceiptNotice} />
          ) : null}
        </View>
      );

    case 'submitting':
      return (
        <View style={styles.sheet} testID="receipt-submitting">
          <ActivityIndicator
            size="large"
            color={colors.accentPrimary}
            style={styles.spinner}
          />
          <Text style={styles.title}>Menyimpan pengeluaran...</Text>
          <Text style={styles.description}>
            Gambar struk tetap di HP kamu. Hanya teksnya yang dikirim ke server.
          </Text>
          {queuedReceiptNotice ? (
            <QueuedReceiptBanner isLastChild message={queuedReceiptNotice} />
          ) : null}
        </View>
      );

    case 'saved': {
      const hasMerchant = state.expense.merchant !== null;
      return (
        <View style={styles.sheet} testID="receipt-saved">
          <View style={styles.pillHealthy}>
            <View style={styles.healthyDot} />
            <Text style={styles.pillHealthyText}>Tersimpan</Text>
          </View>

          <Text style={styles.title}>Pengeluaran tersimpan</Text>

          <Text
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            numberOfLines={1}
            style={styles.heroAmount}
            testID="saved-amount"
          >
            {formatRupiah(state.expense.amount)}
          </Text>

          <View style={styles.detailList}>
            <View style={styles.detailRow}>
              <Text style={styles.rowLabel}>Toko</Text>
              <Text
                numberOfLines={1}
                style={hasMerchant ? styles.rowValue : styles.rowValueMuted}
                testID="saved-merchant"
              >
                {state.expense.merchant ?? 'Toko tidak terbaca'}
              </Text>
            </View>

            <View style={styles.hairlineDivider} />

            <View style={styles.detailRow}>
              <Text style={styles.rowLabel}>Tanggal</Text>
              <Text style={styles.rowDate} testID="saved-date">
                {formatIndonesianDate(state.expense.spent_on)}
              </Text>
            </View>
          </View>

          {queuedReceiptNotice ? (
            <QueuedReceiptBanner message={queuedReceiptNotice} />
          ) : null}

          <ActionButton
            disabled={buttonsDisabled}
            label="Selesai"
            variant={primaryActionVariant}
            onPress={onDismiss}
            testID="receipt-done-button"
          />
        </View>
      );
    }

    case 'duplicate':
      return (
        <View style={styles.sheet} testID="receipt-duplicate">
          <View style={styles.bannerWarning}>
            <View style={styles.warningDot} />
            <Text style={styles.bannerWarningLabel}>Perlu konfirmasi</Text>
          </View>

          <Text style={styles.title}>Pengeluaran mirip sudah tercatat</Text>
          <Text style={styles.description} testID="duplicate-message">
            {state.message}
          </Text>

          <ExpensePreviewBlock
            expense={state.existingExpense}
            merchantTestId="duplicate-merchant"
            amountTestId="duplicate-amount"
            dateTestId="duplicate-date"
          />

          {queuedReceiptNotice ? (
            <QueuedReceiptBanner message={queuedReceiptNotice} />
          ) : null}

          <View style={styles.buttonRow}>
            <ActionButton
              disabled={buttonsDisabled}
              flex
              label="Batal"
              variant="secondary"
              onPress={() => onCancelDuplicate(state.flowId)}
              testID="duplicate-cancel-button"
            />
            <ActionButton
              disabled={buttonsDisabled}
              flex
              label="Tetap simpan"
              variant={primaryActionVariant}
              onPress={() => onConfirmDuplicate(state.flowId)}
              testID="duplicate-confirm-button"
            />
          </View>
        </View>
      );

    case 'manual_fallback':
      return (
        <View style={styles.sheet} testID="receipt-manual-fallback">
          <View style={styles.bannerInfo}>
            <Text style={styles.bannerInfoLabel}>Perlu diisi manual</Text>
            <Text
              style={styles.bannerInfoText}
              testID="manual-fallback-message"
            >
              {state.message}
            </Text>
          </View>

          <Text style={styles.title}>Isi pengeluaran sendiri</Text>
          <Text style={styles.description}>
            Teks struk tidak disimpan. Lanjutkan pencatatan lewat form input
            manual.
          </Text>

          {queuedReceiptNotice ? (
            <QueuedReceiptBanner message={queuedReceiptNotice} />
          ) : null}

          <View style={styles.buttonStack}>
            {onManualInputPress ? (
              <ActionButton
                disabled={buttonsDisabled || manualInputDisabled}
                label="Isi manual"
                variant="primary"
                onPress={() => {
                  if (
                    manualInputDisabled ||
                    handledManualFallbackFlowIdRef.current === state.flowId
                  ) {
                    return;
                  }
                  const didOpen = onManualInputPress(
                    state.reason,
                    state.message
                  );
                  if (didOpen === true) {
                    handledManualFallbackFlowIdRef.current = state.flowId;
                  }
                }}
                testID="manual-fallback-open-button"
              />
            ) : null}
            <ActionButton
              disabled={buttonsDisabled}
              label="Tutup"
              variant={
                onManualInputPress ? 'secondary' : primaryActionVariant
              }
              onPress={onDismiss}
              testID="receipt-dismiss-button"
            />
          </View>
        </View>
      );

    case 'auth_required':
      return (
        <View style={styles.sheet} testID="receipt-auth-required">
          <View style={styles.bannerDanger}>
            <Text style={styles.bannerDangerLabel}>Belum login</Text>
            <Text style={styles.bannerDangerText} testID="auth-required-message">
              {state.message}
            </Text>
          </View>

          <Text style={styles.title}>Masuk ke Strugo terlebih dahulu</Text>

          {queuedReceiptNotice ? (
            <QueuedReceiptBanner message={queuedReceiptNotice} />
          ) : null}

          <ActionButton
            disabled={buttonsDisabled}
            label="Tutup"
            variant="secondary"
            onPress={onDismiss}
            testID="receipt-dismiss-button"
          />
        </View>
      );

    case 'error': {
      const isUncertainOutcome =
        state.kind === 'network' ||
        state.kind === 'timeout' ||
        (state.kind === 'server' && state.canRetry);
      const errorTitle = isUncertainOutcome
        ? 'Belum pasti tersimpan'
        : 'Struk tidak dapat disimpan';
      const bannerLabel =
        state.kind === 'timeout'
          ? 'Waktu tunggu habis'
          : state.kind === 'network'
            ? 'Koneksi terganggu'
            : isUncertainOutcome
              ? 'Status belum pasti'
              : 'Gagal memproses';

      return (
        <View style={styles.sheet} testID="receipt-error">
          <View style={styles.bannerDanger}>
            <Text style={styles.bannerDangerLabel}>{bannerLabel}</Text>
            <Text style={styles.bannerDangerText} testID="receipt-error-message">
              {state.message}
            </Text>
          </View>

          <Text style={styles.title} testID="receipt-error-title">
            {errorTitle}
          </Text>

          {queuedReceiptNotice ? (
            <QueuedReceiptBanner message={queuedReceiptNotice} />
          ) : null}

          <View style={styles.buttonRow}>
            <ActionButton
              disabled={buttonsDisabled}
              flex
              label="Tutup"
              variant="secondary"
              onPress={onDismiss}
              testID="receipt-dismiss-button"
            />
            {state.canRetry ? (
              <ActionButton
                accessibilityLabel="Coba lagi kirim struk"
                disabled={buttonsDisabled}
                flex
                label="Coba lagi"
                variant={primaryActionVariant}
                onPress={() => onRetry(state.flowId)}
                testID="receipt-retry-button"
              />
            ) : null}
          </View>
        </View>
      );
    }
  }
}

const styles = StyleSheet.create({
  sheet: {
    borderRadius: radii.sheet,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
    padding: spacing.lg,
    ...elevation.sheet,
  },
  spinner: {
    marginBottom: spacing.lg,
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
    marginBottom: spacing.md,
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
  bannerWarning: {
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
    marginBottom: spacing.md,
  },
  warningDot: {
    width: spacing.sm,
    height: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.warningSolid,
  },
  bannerWarningLabel: {
    ...typography.caption,
    color: colors.warningText,
  },
  bannerInfo: {
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.infoBorder,
    backgroundColor: colors.infoSurface,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  bannerInfoLabel: {
    ...typography.caption,
    color: colors.infoText,
    marginBottom: spacing.xs,
  },
  bannerInfoText: {
    ...typography.body,
    color: colors.infoText,
  },
  queuedNoticeBannerLast: {
    marginBottom: 0,
  },
  bannerDanger: {
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.dangerSurface,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  bannerDangerLabel: {
    ...typography.caption,
    color: colors.dangerText,
    marginBottom: spacing.xs,
  },
  bannerDangerText: {
    ...typography.body,
    color: colors.dangerText,
  },
  title: {
    ...typography.sectionTitle,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  description: {
    ...typography.body,
    color: colors.textSecondary,
    marginBottom: spacing.lg,
  },
  heroAmount: {
    ...typography.heroAmount,
    color: colors.textPrimary,
    marginBottom: spacing.lg,
  },
  detailList: {
    borderTopWidth: layout.hairline,
    borderBottomWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    marginBottom: spacing.lg,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  previewBlock: {
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.lg,
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  hairlineDivider: {
    height: layout.hairline,
    backgroundColor: colors.borderSubtle,
  },
  rowLabel: {
    ...typography.label,
    color: colors.textSecondary,
  },
  rowValue: {
    ...typography.bodyStrong,
    color: colors.textPrimary,
    flexShrink: 1,
    textAlign: 'right',
  },
  rowValueMuted: {
    ...typography.body,
    color: colors.textMuted,
    flexShrink: 1,
    textAlign: 'right',
  },
  rowAmount: {
    ...typography.amountRow,
    color: colors.textPrimary,
  },
  rowDate: {
    ...typography.bodyStrong,
    ...tabularNumsStyle,
    color: colors.textPrimary,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  buttonStack: {
    gap: spacing.sm,
  },
  buttonFlex: {
    flex: 1,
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
  primaryButton: {
    backgroundColor: colors.accentPrimary,
  },
  primaryButtonPressed: {
    backgroundColor: colors.accentPressed,
  },
  primaryButtonDisabled: {
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surfaceSubtle,
  },
  primaryButtonText: {
    ...typography.bodyStrong,
    color: colors.textInverse,
  },
  primaryButtonTextDisabled: {
    ...typography.bodyStrong,
    color: colors.textMuted,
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
  secondaryButtonDisabled: {
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surfaceSubtle,
  },
  secondaryButtonText: {
    ...typography.bodyStrong,
    color: colors.textPrimary,
  },
  secondaryButtonTextDisabled: {
    ...typography.bodyStrong,
    color: colors.textMuted,
  },
});
