import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { type EnvResult } from '../config/env';
import {
  type ManualFallbackReason,
  type ReceiptFlowState,
} from '../hooks/useReceiptShareFlow';
import { ReceiptShareView } from './ReceiptShareView';

interface HomeScreenProps {
  readonly envResult: EnvResult;
  readonly receiptState?: ReceiptFlowState;
  readonly onConfirmDuplicate?: () => void;
  readonly onCancelDuplicate?: () => void;
  readonly onRetryReceipt?: () => void;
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
              <Text style={styles.cardLabel}>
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
                Strugo. Teks dibaca di HP dan gambar tidak pernah dikirim ke
                server.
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
    backgroundColor: '#F8FAFC',
  },
  container: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  title: {
    fontSize: 32,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    lineHeight: 24,
    color: '#475569',
    marginBottom: 24,
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 16,
  },
  cardReady: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E2E8F0',
  },
  cardError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  guideCard: {
    marginTop: 12,
  },
  cardLabel: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: '#64748B',
    marginBottom: 6,
  },
  cardValue: {
    fontSize: 15,
    color: '#0F172A',
  },
  guideText: {
    fontSize: 14,
    lineHeight: 20,
    color: '#475569',
  },
  cardErrorText: {
    fontSize: 14,
    lineHeight: 20,
    color: '#991B1B',
  },
});
