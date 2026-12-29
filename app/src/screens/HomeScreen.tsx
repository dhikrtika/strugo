import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { type EnvResult } from '../config/env';
import {
  type ManualFallbackReason,
  type ReceiptFlowState,
} from '../hooks/useReceiptShareFlow';
import {
  colors,
  layout,
  radii,
  spacing,
  typography,
} from '../theme/tokens';
import { ReceiptShareView } from './ReceiptShareView';

interface HomeScreenProps {
  readonly envResult: EnvResult;
  readonly receiptState?: ReceiptFlowState;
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
  onConfirmDuplicate = NOOP,
  onCancelDuplicate = NOOP,
  onRetryReceipt = NOOP,
  onDismissReceipt = NOOP,
  onManualInputPress,
}: HomeScreenProps) {
  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <Text style={styles.title}>Strugo</Text>
        <Text style={styles.subtitle}>
          Catat pengeluaran QRIS dan pantau sisa anggaran bulan ini.
        </Text>

        {receiptState.status !== 'idle' ? (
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
  container: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: layout.screenMargin,
  },
  title: {
    ...typography.screenTitle,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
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
});
