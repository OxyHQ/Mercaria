import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '@oxy.so/bloom/button';
import { Field } from '@oxy.so/bloom/field';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { Textarea } from '@oxy.so/bloom/textarea';
import { Text } from '@mercaria/ui';
import { DSA_COMPLAINTS_EMAIL } from '@mercaria/shared-types';
import { apiNoticeFailure } from '@/lib/api/notices';
import { useSubmitComplaint } from '@/lib/hooks/use-notices';
import { useTranslation } from '@/lib/i18n';
import { NOTICE_EXPLANATION_MAX, type NoticeFailure } from '@/lib/notices/notice-form';

const FAILURE_KEYS: Readonly<Record<NoticeFailure, string>> = {
  forbidden: 'notices.complaint.error.forbidden',
  windowClosed: 'notices.complaint.error.windowClosed',
  notFound: 'notices.complaint.error.notFound',
  invalid: 'notices.complaint.error.invalid',
  generic: 'notices.complaint.error.generic',
};

/**
 * Challenge a decision (DSA Art. 20), free of charge.
 *
 * A signed-in person is identified by their account. Somebody who filed a notice
 * without one proves it is theirs with the email address they gave it, so that is
 * the one extra field, asked only when `askEmail` is set.
 */
export function ComplaintForm({
  statementReference,
  askEmail,
}: {
  statementReference: string;
  askEmail: boolean;
}) {
  const { t } = useTranslation();
  const complaint = useSubmitComplaint();
  const [explanation, setExplanation] = useState('');
  const [email, setEmail] = useState('');
  const ready = explanation.trim().length > 0 && (!askEmail || email.trim().length > 0);

  if (complaint.isSuccess) {
    return (
      <Text accessibilityRole="text" className="text-sm text-foreground">
        {t('notices.complaint.sent', { reference: complaint.data.reference })}
      </Text>
    );
  }

  return (
    <View className="gap-3 rounded-2xl border border-border p-4">
      <Text accessibilityRole="header" className="text-lg font-semibold">
        {t('notices.complaint.heading')}
      </Text>
      <Text className="text-sm text-muted-foreground">{t('notices.complaint.intro')}</Text>
      <Field label={t('notices.complaint.explanation')}>
        <Textarea
          value={explanation}
          onValueChange={setExplanation}
          maxLength={NOTICE_EXPLANATION_MAX}
          rows={4}
          autoResize
        />
      </Field>
      {askEmail ? (
        <>
          <Field label={t('notices.field.email')}>
            <TextFieldInput
              label={t('notices.field.email')}
              placeholder={null}
              value={email}
              onValueChange={setEmail}
            />
          </Field>
          <Text className="text-sm text-muted-foreground">{t('notices.complaint.emailHelp')}</Text>
        </>
      ) : null}
      {complaint.isError ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(FAILURE_KEYS[apiNoticeFailure(complaint.error)], { email: DSA_COMPLAINTS_EMAIL })}
        </Text>
      ) : null}
      <View className="flex-row">
        <Button
          tone="accent"
          disabled={!ready}
          loading={complaint.isPending}
          onPress={() =>
            complaint.mutate({
              reference: statementReference,
              explanation: explanation.trim(),
              ...(askEmail ? { complainantEmail: email.trim() } : {}),
            })
          }
        >
          {t('notices.complaint.send')}
        </Button>
      </View>
    </View>
  );
}
