import { type ComponentRef, useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useManualExpenseForm } from '../hooks/useManualExpenseForm';
import {
  type createManualExpense,
  type ManualExpenseRecord,
} from '../services/expenseApi';
import {
  colors,
  layout,
  radii,
  spacing,
  tabularNumsStyle,
  typography,
} from '../theme/tokens';
import { formatIndonesianDate, isValidCalendarDate } from '../utils/date';

export interface ManualExpenseScreenProps {
  readonly apiUrl: string | null;
  readonly authToken: string | null;
  readonly fallbackBannerMessage?: string | null;
  readonly createExpense?: typeof createManualExpense;
  readonly createRequestId?: () => string;
  readonly getTodayLocalDate?: () => string;
  readonly requestTimeoutMs?: number;
  readonly onSaved: (expense: ManualExpenseRecord) => void;
  readonly onCancel: () => void;
  readonly onSessionExpired?: (message: string, rejectedToken: string) => void;
}

type FocusedField = 'amount' | 'merchant' | 'spent_on' | null;

export function ManualExpenseScreen({
  apiUrl,
  authToken,
  fallbackBannerMessage = null,
  createExpense,
  createRequestId,
  getTodayLocalDate,
  requestTimeoutMs,
  onSaved,
  onCancel,
  onSessionExpired,
}: ManualExpenseScreenProps) {
  const form = useManualExpenseForm({
    apiUrl,
    authToken,
    createExpense,
    createRequestId,
    getTodayLocalDate,
    requestTimeoutMs,
    onSaved,
    onSessionExpired,
  });

  const [focusedField, setFocusedField] = useState<FocusedField>(null);
  const amountInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const merchantInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const dateInputRef = useRef<ComponentRef<typeof TextInput>>(null);

  const handleBackPress = useCallback(() => {
    form.reset();
    onCancel();
  }, [form, onCancel]);

  const handleAmountContainerPress = useCallback(() => {
    if (!form.isSubmitting) {
      amountInputRef.current?.focus();
    }
  }, [form.isSubmitting]);

  const trimmedSpentOn = form.spentOn.trim();
  const isTodaySelected = trimmedSpentOn === form.todayDate;
  const isYesterdaySelected = trimmedSpentOn === form.yesterdayDate;
  const hasValidDateHelper = isValidCalendarDate(trimmedSpentOn);
  const formattedDateHelper = hasValidDateHelper
    ? formatIndonesianDate(trimmedSpentOn)
    : null;

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.keyboardContainer}
      >
        <View style={styles.topBar}>
          <Pressable
            accessibilityLabel="Kembali ke beranda"
            accessibilityRole="button"
            onPress={handleBackPress}
            style={({ pressed }) => [
              styles.backButton,
              pressed ? styles.backButtonPressed : undefined,
            ]}
            testID="manual-expense-back-button"
          >
            <Text style={styles.backButtonText}>Kembali</Text>
          </Pressable>
          <Text style={styles.screenTitle}>Catat pengeluaran</Text>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          testID="manual-expense-screen"
        >
          {fallbackBannerMessage ? (
            <View
              accessibilityRole="alert"
              style={styles.infoBanner}
              testID="manual-expense-fallback-banner"
            >
              <Text style={styles.infoBannerText}>{fallbackBannerMessage}</Text>
            </View>
          ) : null}

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Nominal</Text>
            <Pressable
              accessibilityLabel="Isi nominal pengeluaran"
              onPress={handleAmountContainerPress}
              style={[
                styles.amountInputContainer,
                form.fieldErrors.amount
                  ? styles.inputErrorBorder
                  : focusedField === 'amount'
                    ? styles.inputFocusedBorder
                    : styles.inputDefaultBorder,
              ]}
              testID="manual-amount-pressable"
            >
              <Text style={styles.amountPrefix} testID="manual-amount-prefix">
                Rp
              </Text>
              <TextInput
                ref={amountInputRef}
                accessibilityLabel="Nominal"
                editable={!form.isSubmitting}
                keyboardType="number-pad"
                onBlur={() =>
                  setFocusedField((prev) => (prev === 'amount' ? null : prev))
                }
                onChangeText={form.setAmountText}
                onFocus={() => setFocusedField('amount')}
                onSubmitEditing={() => merchantInputRef.current?.focus()}
                placeholder="0"
                placeholderTextColor={colors.textMuted}
                returnKeyType="next"
                style={styles.amountInput}
                testID="manual-amount-input"
                value={form.amountText}
              />
            </Pressable>
            {form.fieldErrors.amount ? (
              <Text
                accessibilityRole="alert"
                style={styles.fieldErrorText}
                testID="manual-amount-error"
              >
                {form.fieldErrors.amount}
              </Text>
            ) : null}
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Nama toko</Text>
            <TextInput
              ref={merchantInputRef}
              accessibilityLabel="Nama toko"
              editable={!form.isSubmitting}
              onBlur={() =>
                setFocusedField((prev) => (prev === 'merchant' ? null : prev))
              }
              onChangeText={form.setMerchant}
              onFocus={() => setFocusedField('merchant')}
              onSubmitEditing={() => dateInputRef.current?.focus()}
              placeholder="Contoh: Warung Bu Sari"
              placeholderTextColor={colors.textMuted}
              returnKeyType="next"
              style={[
                styles.textInput,
                form.fieldErrors.merchant
                  ? styles.inputErrorBorder
                  : focusedField === 'merchant'
                    ? styles.inputFocusedBorder
                    : styles.inputDefaultBorder,
              ]}
              testID="manual-merchant-input"
              value={form.merchant}
            />
            {form.fieldErrors.merchant ? (
              <Text
                accessibilityRole="alert"
                style={styles.fieldErrorText}
                testID="manual-merchant-error"
              >
                {form.fieldErrors.merchant}
              </Text>
            ) : null}
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Tanggal</Text>

            <View style={styles.chipRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{
                  selected: isTodaySelected,
                  disabled: form.isSubmitting,
                }}
                disabled={form.isSubmitting}
                onPress={form.selectToday}
                style={({ pressed }) => [
                  styles.dateChip,
                  isTodaySelected
                    ? styles.dateChipActive
                    : pressed
                      ? styles.dateChipInactivePressed
                      : styles.dateChipInactive,
                ]}
                testID="manual-date-chip-today"
              >
                <Text
                  style={
                    isTodaySelected
                      ? styles.dateChipTextActive
                      : styles.dateChipTextInactive
                  }
                >
                  Hari ini
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityState={{
                  selected: isYesterdaySelected,
                  disabled: form.isSubmitting,
                }}
                disabled={form.isSubmitting}
                onPress={form.selectYesterday}
                style={({ pressed }) => [
                  styles.dateChip,
                  isYesterdaySelected
                    ? styles.dateChipActive
                    : pressed
                      ? styles.dateChipInactivePressed
                      : styles.dateChipInactive,
                ]}
                testID="manual-date-chip-yesterday"
              >
                <Text
                  style={
                    isYesterdaySelected
                      ? styles.dateChipTextActive
                      : styles.dateChipTextInactive
                  }
                >
                  Kemarin
                </Text>
              </Pressable>
            </View>

            <TextInput
              ref={dateInputRef}
              accessibilityLabel="Tanggal"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!form.isSubmitting}
              onBlur={() =>
                setFocusedField((prev) => (prev === 'spent_on' ? null : prev))
              }
              onChangeText={form.setSpentOn}
              onFocus={() => setFocusedField('spent_on')}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.textMuted}
              returnKeyType="done"
              style={[
                styles.textInput,
                styles.dateInputText,
                form.fieldErrors.spent_on
                  ? styles.inputErrorBorder
                  : focusedField === 'spent_on'
                    ? styles.inputFocusedBorder
                    : styles.inputDefaultBorder,
              ]}
              testID="manual-date-input"
              value={form.spentOn}
            />

            {formattedDateHelper ? (
              <Text style={styles.dateHelperText} testID="manual-date-helper">
                {formattedDateHelper}
              </Text>
            ) : null}

            {form.fieldErrors.spent_on ? (
              <Text
                accessibilityRole="alert"
                style={styles.fieldErrorText}
                testID="manual-date-error"
              >
                {form.fieldErrors.spent_on}
              </Text>
            ) : null}
          </View>

          {form.formError ? (
            <View
              accessibilityRole="alert"
              style={styles.formErrorBanner}
              testID="manual-expense-form-error"
            >
              <Text style={styles.formErrorText}>{form.formError}</Text>
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{
              disabled: form.isSubmitting,
              busy: form.isSubmitting,
            }}
            disabled={form.isSubmitting}
            onPress={() => {
              void form.submit();
            }}
            style={({ pressed }) => [
              styles.submitButton,
              form.isSubmitting || pressed
                ? styles.submitButtonPressed
                : undefined,
            ]}
            testID="manual-expense-submit-button"
          >
            {form.isSubmitting ? (
              <View style={styles.submittingRow}>
                <ActivityIndicator color={colors.textInverse} size="small" />
                <Text style={styles.submitButtonText}>Menyimpan...</Text>
              </View>
            ) : (
              <Text style={styles.submitButtonText}>Simpan</Text>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  keyboardContainer: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: layout.screenMargin,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  backButton: {
    minHeight: layout.touchMin,
    minWidth: layout.touchMin,
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backButtonPressed: {
    backgroundColor: colors.surfaceSubtle,
  },
  backButtonText: {
    ...typography.bodyStrong,
    color: colors.textSecondary,
  },
  screenTitle: {
    ...typography.screenTitle,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  scrollContent: {
    paddingHorizontal: layout.screenMargin,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xxl,
    gap: spacing.lg,
  },
  infoBanner: {
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.infoBorder,
    backgroundColor: colors.infoSurface,
    padding: spacing.md,
  },
  infoBannerText: {
    ...typography.body,
    color: colors.infoText,
  },
  fieldGroup: {
    gap: spacing.sm,
  },
  fieldLabel: {
    ...typography.label,
    color: colors.textSecondary,
  },
  inputDefaultBorder: {
    borderWidth: layout.hairline,
    borderColor: colors.borderStrong,
  },
  inputFocusedBorder: {
    borderWidth: layout.borderFocus,
    borderColor: colors.accentPrimary,
  },
  inputErrorBorder: {
    borderWidth: layout.borderError,
    borderColor: colors.dangerSolid,
  },
  amountInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: layout.amountInputHeight,
    borderRadius: radii.control,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    gap: spacing.xs,
  },
  amountPrefix: {
    ...typography.inputAmount,
    color: colors.textSecondary,
  },
  amountInput: {
    ...typography.inputAmount,
    color: colors.textPrimary,
    flex: 1,
    paddingVertical: spacing.sm,
  },
  textInput: {
    ...typography.body,
    color: colors.textPrimary,
    minHeight: layout.inputHeight,
    borderRadius: radii.control,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  dateInputText: {
    ...tabularNumsStyle,
  },
  chipRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  dateChip: {
    minHeight: layout.touchMin,
    minWidth: layout.touchMin,
    borderRadius: radii.pill,
    borderWidth: layout.hairline,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateChipActive: {
    backgroundColor: colors.accentSubtle,
    borderColor: colors.accentPrimary,
  },
  dateChipInactive: {
    backgroundColor: colors.surface,
    borderColor: colors.borderStrong,
  },
  dateChipInactivePressed: {
    backgroundColor: colors.surfaceSubtle,
    borderColor: colors.borderStrong,
  },
  dateChipTextActive: {
    ...typography.bodyStrong,
    color: colors.accentText,
  },
  dateChipTextInactive: {
    ...typography.bodyStrong,
    color: colors.textPrimary,
  },
  dateHelperText: {
    ...typography.caption,
    ...tabularNumsStyle,
    color: colors.textSecondary,
  },
  fieldErrorText: {
    ...typography.caption,
    color: colors.dangerText,
  },
  formErrorBanner: {
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.dangerSurface,
    padding: spacing.md,
  },
  formErrorText: {
    ...typography.body,
    color: colors.dangerText,
  },
  submitButton: {
    height: layout.buttonHeight,
    minHeight: layout.touchMin,
    borderRadius: radii.control,
    backgroundColor: colors.accentPrimary,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.xs,
  },
  submitButtonPressed: {
    backgroundColor: colors.accentPressed,
  },
  submittingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  submitButtonText: {
    ...typography.bodyStrong,
    color: colors.textInverse,
  },
});
