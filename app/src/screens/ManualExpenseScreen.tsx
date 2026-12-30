import {
  type ComponentRef,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  BackHandler,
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
  type CreateManualExpensePayload,
  type ManualExpenseRecord,
} from '../services/expenseApi';
import { type PendingManualExpenseStorage } from '../services/pendingManualExpenseStorage';
import {
  colors,
  elevation,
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
  readonly accountKey?: string | null;
  readonly initialPendingSubmission?: CreateManualExpensePayload | null;
  readonly pendingExpenseStorage?: PendingManualExpenseStorage;
  readonly fallbackBannerMessage?: string | null;
  readonly deferredShareNotice?: string | null;
  readonly createExpense?: typeof createManualExpense;
  readonly createRequestId?: () => string;
  readonly getTodayLocalDate?: () => string;
  readonly requestTimeoutMs?: number;
  readonly onSaved: (expense: ManualExpenseRecord) => void;
  readonly onCancel: () => void;
  readonly onSessionExpired?: (message: string, rejectedToken: string) => void;
  readonly onPendingSubmissionChange?: (
    pending: CreateManualExpensePayload | null
  ) => void;
}

type FocusedField = 'amount' | 'merchant' | 'spent_on' | null;

const LEAVE_BLOCKED_MESSAGE =
  'Tunggu sebentar sampai pengiriman selesai agar tidak terjadi data ganda.';

export function ManualExpenseScreen({
  apiUrl,
  authToken,
  accountKey = null,
  initialPendingSubmission = null,
  pendingExpenseStorage,
  fallbackBannerMessage = null,
  deferredShareNotice = null,
  createExpense,
  createRequestId,
  getTodayLocalDate,
  requestTimeoutMs,
  onSaved,
  onCancel,
  onSessionExpired,
  onPendingSubmissionChange,
}: ManualExpenseScreenProps) {
  const form = useManualExpenseForm({
    apiUrl,
    authToken,
    accountKey,
    initialPendingSubmission,
    pendingExpenseStorage,
    createExpense,
    createRequestId,
    getTodayLocalDate,
    requestTimeoutMs,
    onSaved,
    onSessionExpired,
    onPendingSubmissionChange,
  });

  const [focusedField, setFocusedField] = useState<FocusedField>(null);
  const [isDiscardConfirmVisible, setIsDiscardConfirmVisible] = useState(false);
  const [leaveBlockedMessage, setLeaveBlockedMessage] = useState<string | null>(
    null
  );

  const amountInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const merchantInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const dateInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const lastAmountKeyWasBackspaceRef = useRef(false);

  const handleRequestClose = useCallback((): boolean => {
    if (form.isSubmitting) {
      setLeaveBlockedMessage(LEAVE_BLOCKED_MESSAGE);
      return true;
    }

    // While in uncertain_retry, the pending submission is safely persisted in
    // secure storage; allow returning to Home immediately without trapping the user.
    if (form.submissionStatus === 'uncertain_retry') {
      setLeaveBlockedMessage(null);
      setIsDiscardConfirmVisible(false);
      onCancel();
      return true;
    }

    if (form.hasUnsavedChanges) {
      setIsDiscardConfirmVisible(true);
      return true;
    }

    setLeaveBlockedMessage(null);
    setIsDiscardConfirmVisible(false);
    form.reset();
    onCancel();
    return true;
  }, [form, onCancel]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      handleRequestClose
    );
    return () => {
      subscription.remove();
    };
  }, [handleRequestClose]);

  const handleConfirmDiscard = useCallback(() => {
    setIsDiscardConfirmVisible(false);
    form.reset();
    onCancel();
  }, [form, onCancel]);

  const handleCancelDiscard = useCallback(() => {
    setIsDiscardConfirmVisible(false);
  }, []);

  const handleAmountContainerPress = useCallback(() => {
    if (!form.isFormLocked) {
      amountInputRef.current?.focus();
    }
  }, [form.isFormLocked]);

  const trimmedSpentOn = form.spentOn.trim();
  const isTodaySelected = trimmedSpentOn === form.todayDate;
  const isYesterdaySelected = trimmedSpentOn === form.yesterdayDate;
  const hasValidDateHelper = isValidCalendarDate(trimmedSpentOn);
  const formattedDateHelper = hasValidDateHelper
    ? formatIndonesianDate(trimmedSpentOn)
    : null;
  const isUncertainRetry = form.submissionStatus === 'uncertain_retry';
  const showLeaveBlockedNotice =
    form.isSubmitting && leaveBlockedMessage !== null;
  const showDiscardConfirm = isDiscardConfirmVisible && !form.isFormLocked;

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
            accessibilityState={{ disabled: form.isSubmitting }}
            disabled={form.isSubmitting}
            onPress={handleRequestClose}
            style={({ pressed }) => [
              styles.backButton,
              !form.isSubmitting && pressed
                ? styles.backButtonPressed
                : undefined,
            ]}
            testID="manual-expense-back-button"
          >
            <Text
              style={
                form.isSubmitting
                  ? styles.backButtonTextDisabled
                  : styles.backButtonText
              }
            >
              Kembali
            </Text>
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

          {deferredShareNotice ? (
            <View
              accessibilityRole="alert"
              style={styles.infoBanner}
              testID="manual-deferred-share-notice"
            >
              <Text style={styles.infoBannerText}>{deferredShareNotice}</Text>
            </View>
          ) : null}

          {showLeaveBlockedNotice ? (
            <View
              accessibilityRole="alert"
              style={styles.warningBanner}
              testID="manual-leave-blocked-notice"
            >
              <Text style={styles.warningBannerText}>{leaveBlockedMessage}</Text>
            </View>
          ) : null}

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>Nominal</Text>
            <Pressable
              accessibilityLabel="Isi nominal pengeluaran"
              onPress={handleAmountContainerPress}
              style={[
                styles.amountInputContainer,
                form.isFormLocked ? styles.inputLockedSurface : undefined,
                form.fieldErrors.amount
                  ? styles.inputErrorBorder
                  : form.isFormLocked
                    ? styles.inputLockedBorder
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
                editable={!form.isFormLocked}
                keyboardType="number-pad"
                onBlur={() =>
                  setFocusedField((prev) => (prev === 'amount' ? null : prev))
                }
                onChangeText={(text) => {
                  const isBackspace = lastAmountKeyWasBackspaceRef.current;
                  lastAmountKeyWasBackspaceRef.current = false;
                  form.setAmountText(text, { isBackspace });
                }}
                onFocus={() => setFocusedField('amount')}
                onKeyPress={(event) => {
                  lastAmountKeyWasBackspaceRef.current =
                    event.nativeEvent.key === 'Backspace';
                }}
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
              editable={!form.isFormLocked}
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
                form.isFormLocked ? styles.inputLockedSurface : undefined,
                form.fieldErrors.merchant
                  ? styles.inputErrorBorder
                  : form.isFormLocked
                    ? styles.inputLockedBorder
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
                  disabled: form.isFormLocked,
                }}
                disabled={form.isFormLocked}
                onPress={form.selectToday}
                style={({ pressed }) => [
                  styles.dateChip,
                  isTodaySelected
                    ? styles.dateChipActive
                    : form.isFormLocked
                      ? styles.dateChipLocked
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
                      : form.isFormLocked
                        ? styles.dateChipTextLocked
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
                  disabled: form.isFormLocked,
                }}
                disabled={form.isFormLocked}
                onPress={form.selectYesterday}
                style={({ pressed }) => [
                  styles.dateChip,
                  isYesterdaySelected
                    ? styles.dateChipActive
                    : form.isFormLocked
                      ? styles.dateChipLocked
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
                      : form.isFormLocked
                        ? styles.dateChipTextLocked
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
              editable={!form.isFormLocked}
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
                form.isFormLocked ? styles.inputLockedSurface : undefined,
                form.fieldErrors.spent_on
                  ? styles.inputErrorBorder
                  : form.isFormLocked
                    ? styles.inputLockedBorder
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

          {isUncertainRetry ? (
            <View
              accessibilityRole="alert"
              style={styles.warningBanner}
              testID="manual-expense-uncertain-banner"
            >
              <Text style={styles.warningBannerTitle}>
                Belum pasti tersimpan
              </Text>
              {form.formError ? (
                <Text
                  style={styles.warningBannerText}
                  testID="manual-expense-form-error"
                >
                  {form.formError}
                </Text>
              ) : null}
              <Text style={styles.warningBannerCaption}>
                Isian dikunci sementara agar kiriman ulang memakai data yang
                sama dan tidak membuat data ganda. Kamu tetap bisa kembali ke
                beranda dan melanjutkannya nanti.
              </Text>
            </View>
          ) : form.formError ? (
            <View
              accessibilityRole="alert"
              style={styles.formErrorBanner}
              testID="manual-expense-form-error"
            >
              <Text style={styles.formErrorText}>{form.formError}</Text>
            </View>
          ) : null}

          {showDiscardConfirm ? (
            <View
              accessibilityRole="alert"
              style={styles.discardSheet}
              testID="manual-discard-confirm-sheet"
            >
              <View style={styles.discardTextBlock}>
                <Text style={styles.discardTitle}>
                  Buang catatan belum disimpan?
                </Text>
                <Text style={styles.discardDescription}>
                  Isian yang sudah kamu tulis belum tersimpan dan akan hilang.
                </Text>
              </View>

              <View style={styles.discardButtonRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={handleCancelDiscard}
                  style={({ pressed }) => [
                    styles.discardButtonBase,
                    styles.discardButtonFlex,
                    pressed
                      ? styles.secondaryButtonPressed
                      : styles.secondaryButton,
                  ]}
                  testID="manual-discard-cancel-button"
                >
                  <Text style={styles.secondaryButtonText}>Lanjut isi</Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={handleConfirmDiscard}
                  style={({ pressed }) => [
                    styles.discardButtonBase,
                    styles.discardButtonFlex,
                    pressed ? styles.dangerButtonPressed : styles.dangerButton,
                  ]}
                  testID="manual-discard-confirm-button"
                >
                  <Text style={styles.dangerButtonText}>Buang</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{
                disabled: form.isSubmitting,
                busy: form.isSubmitting,
              }}
              disabled={form.isSubmitting}
              onPress={() => {
                setLeaveBlockedMessage(null);
                setIsDiscardConfirmVisible(false);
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
                <Text style={styles.submitButtonText}>
                  {isUncertainRetry ? 'Coba simpan lagi' : 'Simpan'}
                </Text>
              )}
            </Pressable>
          )}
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
  backButtonTextDisabled: {
    ...typography.bodyStrong,
    color: colors.textMuted,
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
  warningBanner: {
    borderRadius: radii.sm,
    borderWidth: layout.hairline,
    borderColor: colors.warningBorder,
    backgroundColor: colors.warningSurface,
    padding: spacing.md,
    gap: spacing.xs,
  },
  warningBannerTitle: {
    ...typography.bodyStrong,
    color: colors.warningText,
  },
  warningBannerText: {
    ...typography.body,
    color: colors.warningText,
  },
  warningBannerCaption: {
    ...typography.caption,
    color: colors.warningText,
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
  inputLockedSurface: {
    backgroundColor: colors.surfaceSubtle,
  },
  inputLockedBorder: {
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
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
  dateChipLocked: {
    backgroundColor: colors.surfaceSubtle,
    borderColor: colors.borderSubtle,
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
  dateChipTextLocked: {
    ...typography.bodyStrong,
    color: colors.textMuted,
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
  discardSheet: {
    borderRadius: radii.sheet,
    borderWidth: layout.hairline,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
    padding: spacing.md,
    gap: spacing.md,
    ...elevation.sheet,
  },
  discardTextBlock: {
    paddingHorizontal: spacing.xs,
    paddingTop: spacing.xs,
    gap: spacing.xs,
  },
  discardTitle: {
    ...typography.sectionTitle,
    color: colors.textPrimary,
  },
  discardDescription: {
    ...typography.body,
    color: colors.textSecondary,
  },
  discardButtonRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  discardButtonBase: {
    height: layout.buttonHeight,
    minHeight: layout.touchMin,
    minWidth: layout.touchMin,
    borderRadius: radii.control,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  discardButtonFlex: {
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
    borderWidth: layout.hairline,
    borderColor: colors.dangerSolid,
    backgroundColor: colors.dangerSolid,
  },
  dangerButtonPressed: {
    borderWidth: layout.hairline,
    borderColor: colors.dangerPressed,
    backgroundColor: colors.dangerPressed,
  },
  dangerButtonText: {
    ...typography.bodyStrong,
    color: colors.textInverse,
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
