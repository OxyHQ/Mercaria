import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { Link } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { Checkbox } from '@oxy.so/bloom/checkbox';
import { Dialog, type DialogControlProps } from '@oxy.so/bloom/dialog';
import { Field } from '@oxy.so/bloom/field';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { Textarea } from '@oxy.so/bloom/textarea';
import type { AbuseReportedType, DsaNoticeReceipt } from '@mercaria/shared-types';
import { Text } from '@mercaria/ui';
import { useSubmitNotice } from '@/lib/hooks/use-notices';
import { useTranslation } from '@/lib/i18n';
import {
  NOTICE_EXPLANATION_MAX,
  buildNoticeInput,
  emptyNoticeForm,
  noticeStatusTarget,
  referenceToCopy,
  validateNotice,
  type NoticeFieldError,
  type NoticeFormState,
  type NoticeReasonKind,
} from '@/lib/notices/notice-form';

/** The words for each way the form can be incomplete. KEYS, resolved at the render site. */
const ERROR_KEYS: Readonly<Record<NoticeFieldError, string>> = {
  explanation: 'notices.error.explanation',
  exactUrl: 'notices.error.exactUrl',
  reporterName: 'notices.error.reporterName',
  reporterEmail: 'notices.error.reporterEmail',
  goodFaith: 'notices.error.goodFaith',
};

const REASON_KEYS: Readonly<Record<NoticeReasonKind, string>> = {
  illegal: 'notices.reason.illegal',
  rules: 'notices.reason.rules',
};
const REASONS: readonly NoticeReasonKind[] = ['illegal', 'rules'];

/** The page being read, on web only; a native app has no address bar to take it from. */
function currentPageUrl(): string | undefined {
  return Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.href : undefined;
}

/**
 * The legal notice (DSA Art. 16): anybody can tell Mercaria a listing, seller, store
 * or review is illegal or against the rules, WITHOUT an account. It is a different
 * door from the signed-in report beside it (`AbuseReportDialog`), which goes to
 * CrowdSource: this one has a reference the notifier keeps, a decision and a
 * statement of reasons, and Mercaria does not email, so the reference IS the receipt.
 */
export function NoticeDialog({
  subjectType,
  subjectId,
  displayName,
  control,
}: {
  subjectType: AbuseReportedType;
  subjectId: string;
  displayName: string;
  control: DialogControlProps;
}) {
  const { t } = useTranslation();
  const subject = { type: subjectType, id: subjectId };
  const [form, setForm] = useState<NoticeFormState>(() =>
    emptyNoticeForm(subject, currentPageUrl()),
  );
  const [touched, setTouched] = useState(false);
  const [receipt, setReceipt] = useState<DsaNoticeReceipt | null>(null);
  const [copied, setCopied] = useState(false);
  const submit = useSubmitNotice();
  const errors = validateNotice(form);
  const set = <K extends keyof NoticeFormState>(key: K, value: NoticeFormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const shown = (field: NoticeFieldError) => touched && errors.includes(field);

  const send = () => {
    setTouched(true);
    const input = buildNoticeInput(form, subject);
    if (!input) return;
    submit.mutate(input, { onSuccess: (result) => setReceipt(result) });
  };

  const copy = async () => {
    if (!receipt) return;
    try {
      setCopied(await Clipboard.setStringAsync(referenceToCopy(receipt.reference)));
    } catch {
      setCopied(false);
    }
  };

  const reset = () => {
    setForm(emptyNoticeForm(subject, currentPageUrl()));
    setTouched(false);
    setReceipt(null);
    setCopied(false);
    submit.reset();
  };

  const errorText = (field: NoticeFieldError) =>
    shown(field) ? (
      <Text accessibilityRole="alert" className="text-sm text-destructive">
        {t(ERROR_KEYS[field])}
      </Text>
    ) : null;

  return (
    <Dialog
      control={control}
      onClose={reset}
      title={t('notices.dialog.title', { name: displayName })}
      description={receipt ? undefined : t('notices.dialog.description')}
      actions={
        receipt
          ? [{ label: t('notices.action.close'), onPress: () => control.close() }]
          : [
              {
                label: submit.isPending ? t('notices.action.sending') : t('notices.action.send'),
                disabled: submit.isPending,
                // Stays open while the notice is in flight and after a failure, so what was typed survives.
                shouldCloseOnPress: false,
                onPress: send,
              },
            ]
      }
    >
      {receipt ? (
        <View className="gap-3 pb-4">
          <Text accessibilityRole="header" className="text-base font-semibold text-foreground">
            {t('notices.receipt.title')}
          </Text>
          <Text className="text-sm text-muted-foreground">
            {t('notices.receipt.referenceLabel')}
          </Text>
          <Text selectable className="text-lg font-semibold tracking-wider text-foreground">
            {receipt.reference}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void copy()}
            className="self-start rounded-full border border-border px-4 py-2"
          >
            <Text className="text-sm text-foreground">
              {copied ? t('notices.receipt.copied') : t('notices.receipt.copy')}
            </Text>
          </Pressable>
          <Text className="text-sm text-muted-foreground">{t('notices.receipt.followUp')}</Text>
          <Link
            href={noticeStatusTarget(receipt.reference)}
            accessibilityRole="link"
            className="self-start underline"
          >
            <Text className="text-sm text-foreground">{t('notices.receipt.follow')}</Text>
          </Link>
        </View>
      ) : (
        <View className="gap-4 pb-4">
          <View className="gap-2" accessibilityRole="radiogroup">
            <Text className="text-sm font-medium text-foreground">{t('notices.reason.label')}</Text>
            {REASONS.map((reason) => {
              const active = form.reasonKind === reason;
              return (
                <Pressable
                  key={reason}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  accessibilityLabel={t(REASON_KEYS[reason])}
                  onPress={() => set('reasonKind', reason)}
                  className={`rounded-xl border px-4 py-3 ${
                    active ? 'border-foreground bg-muted' : 'border-border'
                  }`}
                >
                  <Text className="text-sm text-foreground">{t(REASON_KEYS[reason])}</Text>
                </Pressable>
              );
            })}
          </View>

          <Field label={t('notices.field.explanation')}>
            <Textarea
              value={form.explanation}
              onValueChange={(next) => set('explanation', next)}
              maxLength={NOTICE_EXPLANATION_MAX}
              placeholder={t('notices.field.explanationHelp')}
              rows={5}
              autoResize
            />
          </Field>
          {errorText('explanation')}

          <Field label={t('notices.field.url')}>
            <TextFieldInput
              label={t('notices.field.url')}
              placeholder={null}
              value={form.exactUrl}
              onValueChange={(next) => set('exactUrl', next)}
            />
          </Field>
          {errorText('exactUrl')}

          <Checkbox
            checked={form.csam}
            label={t('notices.csam.label')}
            onCheckedChange={(checked) => set('csam', checked)}
          />
          {form.csam ? (
            <Text className="text-sm text-muted-foreground">{t('notices.csam.note')}</Text>
          ) : null}

          <Field label={t('notices.field.name')}>
            <TextFieldInput
              label={t('notices.field.name')}
              placeholder={null}
              value={form.reporterName}
              onValueChange={(next) => set('reporterName', next)}
            />
          </Field>
          {errorText('reporterName')}

          <Field label={t('notices.field.email')}>
            <TextFieldInput
              label={t('notices.field.email')}
              placeholder={null}
              value={form.reporterEmail}
              onValueChange={(next) => set('reporterEmail', next)}
            />
          </Field>
          {errorText('reporterEmail')}

          <Checkbox
            checked={form.goodFaith}
            label={t('notices.goodFaith')}
            onCheckedChange={(checked) => set('goodFaith', checked)}
          />
          {errorText('goodFaith')}

          {submit.isError ? (
            <Text accessibilityRole="alert" className="text-sm text-destructive">
              {t('notices.error.generic')}
            </Text>
          ) : null}
        </View>
      )}
    </Dialog>
  );
}
