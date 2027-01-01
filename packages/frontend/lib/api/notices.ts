import axios from 'axios';
import type {
  ApiResponse,
  DsaComplaintReceipt,
  DsaNoticeReceipt,
  DsaNoticeStatusDTO,
  StatementOfReasonsDTO,
  SubmitDsaComplaintInput,
  SubmitDsaNoticeInput,
} from '@mercaria/shared-types';
import apiClient from './client';
import { noticeFailureFromStatus, type NoticeFailure } from '../notices/notice-form';

/**
 * Notice and action (DSA Art. 16, 20) and the statements of reasons (Art. 17).
 *
 * `POST /notices`, `GET /notices/:reference` and `POST /notices/complaints` need NO
 * account: the client sends whatever session it has and the server only uses it to
 * match a trusted flagger or the person a statement was addressed to. Mercaria sends
 * no email, so the reference in the receipt is how the notifier comes back.
 */

function unwrap<T>(data: ApiResponse<T>, fallback: string): T {
  if (!data.success || data.data === undefined) {
    throw new Error(data.error ?? data.message ?? fallback);
  }
  return data.data;
}

export async function submitNotice(input: SubmitDsaNoticeInput): Promise<DsaNoticeReceipt> {
  const { data } = await apiClient.post<ApiResponse<DsaNoticeReceipt>>('/notices', input);
  return unwrap(data, 'Could not submit the notice');
}

export async function fetchNoticeStatus(reference: string): Promise<DsaNoticeStatusDTO> {
  const { data } = await apiClient.get<ApiResponse<DsaNoticeStatusDTO>>(
    `/notices/${encodeURIComponent(reference)}`,
  );
  return unwrap(data, 'Could not load the notice');
}

export async function submitComplaint(
  input: SubmitDsaComplaintInput,
): Promise<DsaComplaintReceipt> {
  const { data } = await apiClient.post<ApiResponse<DsaComplaintReceipt>>(
    '/notices/complaints',
    input,
  );
  return unwrap(data, 'Could not submit the complaint');
}

export async function fetchMyStatements(): Promise<StatementOfReasonsDTO[]> {
  const { data } = await apiClient.get<ApiResponse<StatementOfReasonsDTO[]>>('/seller/statements');
  return unwrap(data, 'Could not load your statements of reasons');
}

/** Why a request failed, in the terms a screen words: the HTTP status, nothing else. */
export function apiNoticeFailure(error: unknown): NoticeFailure {
  return noticeFailureFromStatus(axios.isAxiosError(error) ? error.response?.status : undefined);
}
