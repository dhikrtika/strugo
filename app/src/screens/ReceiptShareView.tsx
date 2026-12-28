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
import { type Pengeluaran } from '../services/strukApi';
import { formatRupiah } from '../utils/date';

type ActiveReceiptFlowState = Exclude<ReceiptFlowState, { status: 'idle' }>;

export interface ReceiptShareViewProps {
  readonly state: ActiveReceiptFlowState;
  readonly onConfirmDuplicate: () => void;
  readonly onCancelDuplicate: () => void;
  readonly onRetry: () => void;
  readonly onDismiss: () => void;
  readonly onManualInputPress?: (reason: ManualFallbackReason) => void;
}

function ExpenseDetailsCard({
  pengeluaran,
  merchantTestId,
  nominalTestId,
  dateTestId,
}: {
  readonly pengeluaran: Pengeluaran;
  readonly merchantTestId?: string;
  readonly nominalTestId?: string;
  readonly dateTestId?: string;
}) {
  return (
    <View style={styles.detailCard}>
      <Text style={styles.detailLabel}>Toko</Text>
      <Text style={styles.detailValue} testID={merchantTestId}>
        {pengeluaran.merchant ?? 'Toko tidak terbaca'}
      </Text>

      <Text style={[styles.detailLabel, styles.detailSpacing]}>Nominal</Text>
      <Text style={styles.detailAmount} testID={nominalTestId}>
        {formatRupiah(pengeluaran.nominal)}
      </Text>

      <Text style={[styles.detailLabel, styles.detailSpacing]}>Tanggal</Text>
      <Text style={styles.detailValue} testID={dateTestId}>
        {pengeluaran.tanggal}
      </Text>
    </View>
  );
}

export function ReceiptShareView({
  state,
  onConfirmDuplicate,
  onCancelDuplicate,
  onRetry,
  onDismiss,
  onManualInputPress,
}: ReceiptShareViewProps) {
  switch (state.status) {
    case 'reading_ocr':
      return (
        <View style={styles.card} testID="receipt-reading-ocr">
          <ActivityIndicator size="large" color="#0F172A" style={styles.spinner} />
          <Text style={styles.title}>Membaca teks struk di HP...</Text>
          <Text style={styles.description}>
            Gambar struk diproses langsung di ponsel dan tidak pernah dikirim ke
            server.
          </Text>
        </View>
      );

    case 'submitting':
      return (
        <View style={styles.card} testID="receipt-submitting">
          <ActivityIndicator size="large" color="#0F172A" style={styles.spinner} />
          <Text style={styles.title}>Menyimpan pengeluaran...</Text>
          <Text style={styles.description}>
            Mengirim teks struk ke server untuk membaca nominal, toko, dan
            tanggal.
          </Text>
        </View>
      );

    case 'saved':
      return (
        <View style={[styles.card, styles.cardSuccess]} testID="receipt-saved">
          <Text style={styles.badgeSuccess}>Tersimpan</Text>
          <Text style={styles.title}>Pengeluaran berhasil dicatat</Text>
          <ExpenseDetailsCard
            pengeluaran={state.pengeluaran}
            merchantTestId="saved-merchant"
            nominalTestId="saved-nominal"
            dateTestId="saved-date"
          />
          <Pressable
            accessibilityRole="button"
            onPress={onDismiss}
            style={styles.primaryButton}
            testID="receipt-done-button"
          >
            <Text style={styles.primaryButtonText}>Selesai</Text>
          </Pressable>
        </View>
      );

    case 'duplicate':
      return (
        <View
          style={[styles.card, styles.cardWarning]}
          testID="receipt-duplicate"
        >
          <Text style={styles.badgeWarning}>Perlu konfirmasi</Text>
          <Text style={styles.title}>Pengeluaran mungkin dobel</Text>
          <Text style={styles.description} testID="duplicate-message">
            {state.pesan}
          </Text>
          <ExpenseDetailsCard
            pengeluaran={state.existingPengeluaran}
            merchantTestId="duplicate-merchant"
            nominalTestId="duplicate-nominal"
            dateTestId="duplicate-date"
          />
          <View style={styles.buttonRow}>
            <Pressable
              accessibilityRole="button"
              onPress={onCancelDuplicate}
              style={[styles.secondaryButton, styles.buttonFlex]}
              testID="duplicate-cancel-button"
            >
              <Text style={styles.secondaryButtonText}>Batal</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={onConfirmDuplicate}
              style={[styles.primaryButton, styles.buttonFlex]}
              testID="duplicate-confirm-button"
            >
              <Text style={styles.primaryButtonText}>Tetap simpan</Text>
            </Pressable>
          </View>
        </View>
      );

    case 'manual_fallback':
      return (
        <View
          style={[styles.card, styles.cardWarning]}
          testID="receipt-manual-fallback"
        >
          <Text style={styles.badgeWarning}>Isi manual</Text>
          <Text style={styles.title}>Isi pengeluaran sendiri</Text>
          <Text style={styles.description} testID="manual-fallback-message">
            {state.pesan}
          </Text>
          <Text style={styles.helperText}>
            Teks struk tidak disimpan. Kamu dapat melanjutkan pencatatan lewat
            form input manual.
          </Text>
          <View style={styles.buttonStack}>
            {onManualInputPress ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => onManualInputPress(state.reason)}
                style={styles.primaryButton}
                testID="manual-fallback-open-button"
              >
                <Text style={styles.primaryButtonText}>Buka form manual</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={onDismiss}
              style={
                onManualInputPress ? styles.secondaryButton : styles.primaryButton
              }
              testID="receipt-dismiss-button"
            >
              <Text
                style={
                  onManualInputPress
                    ? styles.secondaryButtonText
                    : styles.primaryButtonText
                }
              >
                Tutup
              </Text>
            </Pressable>
          </View>
        </View>
      );

    case 'auth_required':
      return (
        <View
          style={[styles.card, styles.cardError]}
          testID="receipt-auth-required"
        >
          <Text style={styles.badgeError}>Belum login</Text>
          <Text style={styles.title}>Masuk ke Strugo terlebih dahulu</Text>
          <Text style={styles.errorText} testID="auth-required-message">
            {state.pesan}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={onDismiss}
            style={styles.secondaryButton}
            testID="receipt-dismiss-button"
          >
            <Text style={styles.secondaryButtonText}>Tutup</Text>
          </Pressable>
        </View>
      );

    case 'error':
      return (
        <View style={[styles.card, styles.cardError]} testID="receipt-error">
          <Text style={styles.badgeError}>Gagal memproses</Text>
          <Text style={styles.title}>Struk belum tersimpan</Text>
          <Text style={styles.errorText} testID="receipt-error-message">
            {state.pesan}
          </Text>
          <View style={styles.buttonRow}>
            <Pressable
              accessibilityRole="button"
              onPress={onDismiss}
              style={[styles.secondaryButton, styles.buttonFlex]}
              testID="receipt-dismiss-button"
            >
              <Text style={styles.secondaryButtonText}>Tutup</Text>
            </Pressable>
            {state.canRetry ? (
              <Pressable
                accessibilityRole="button"
                onPress={onRetry}
                style={[styles.primaryButton, styles.buttonFlex]}
                testID="receipt-retry-button"
              >
                <Text style={styles.primaryButtonText}>Coba lagi</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      );
  }
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    padding: 20,
  },
  cardSuccess: {
    borderColor: '#BBF7D0',
    backgroundColor: '#F0FDF4',
  },
  cardWarning: {
    borderColor: '#FDE68A',
    backgroundColor: '#FFFBEB',
  },
  cardError: {
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
  },
  spinner: {
    marginBottom: 16,
  },
  badgeSuccess: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: '#166534',
    marginBottom: 6,
  },
  badgeWarning: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: '#92400E',
    marginBottom: 6,
  },
  badgeError: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: '#991B1B',
    marginBottom: 6,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
  },
  description: {
    fontSize: 15,
    lineHeight: 22,
    color: '#475569',
    marginBottom: 16,
  },
  helperText: {
    fontSize: 13,
    lineHeight: 20,
    color: '#64748B',
    marginBottom: 16,
  },
  errorText: {
    fontSize: 14,
    lineHeight: 20,
    color: '#991B1B',
    marginBottom: 16,
  },
  detailCard: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    padding: 14,
    marginBottom: 16,
  },
  detailLabel: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.3,
    textTransform: 'uppercase',
    color: '#64748B',
    marginBottom: 2,
  },
  detailSpacing: {
    marginTop: 10,
  },
  detailValue: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
  },
  detailAmount: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0F172A',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 12,
  },
  buttonStack: {
    gap: 10,
  },
  buttonFlex: {
    flex: 1,
  },
  primaryButton: {
    borderRadius: 10,
    backgroundColor: '#0F172A',
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  secondaryButton: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0F172A',
  },
});
