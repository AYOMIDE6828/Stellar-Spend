import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({
  pool: { query: vi.fn() },
}));

import { pool } from '@/lib/db';
import {
  getNotificationDeliveriesForTransaction,
  NotificationDeliveryStoreError,
} from '@/lib/notifications/delivery-store';
import { getTransactionNotificationDeliveries } from '@/lib/notifications/service';

const queryMock = vi.mocked(pool.query);

function deliveryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'delivery-1',
    transaction_id: 'tx_status_1',
    user_address: 'GUSER123',
    event_type: 'transaction.completed',
    channel: 'email',
    destination: 'user@example.com',
    status: 'sent',
    template_id: 'tpl-completed',
    subject: 'Payment complete',
    message: 'Your transfer is complete',
    provider_message_id: 'email-1',
    error_message: null,
    attempt_count: '1',
    metadata: null,
    created_at: '1700000000000',
    updated_at: '1700000001000',
    sent_at: '1700000001000',
    ...overrides,
  };
}

describe('notification delivery status (#1634)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('querying delivery status for a transaction', () => {
    it('queries only the deliveries belonging to the requested transaction', async () => {
      queryMock.mockResolvedValue({ rows: [] } as never);

      await getNotificationDeliveriesForTransaction('tx_status_1');

      expect(queryMock).toHaveBeenCalledTimes(1);
      const [sql, params] = queryMock.mock.calls[0] as [string, unknown[]];
      expect(sql).toMatch(/FROM transaction_notification_deliveries/);
      expect(sql).toMatch(/WHERE transaction_id = \$1/);
      expect(params).toEqual(['tx_status_1']);
    });

    it('maps stored rows to delivery records with status and attempt count', async () => {
      queryMock.mockResolvedValue({
        rows: [
          deliveryRow(),
          deliveryRow({
            id: 'delivery-2',
            channel: 'sms',
            status: 'failed',
            error_message: 'carrier rejected',
            attempt_count: '3',
            sent_at: null,
          }),
        ],
      } as never);

      const records = await getNotificationDeliveriesForTransaction('tx_status_1');

      expect(records).toHaveLength(2);
      expect(records[0]).toMatchObject({
        id: 'delivery-1',
        transactionId: 'tx_status_1',
        channel: 'email',
        status: 'sent',
        providerMessageId: 'email-1',
        attemptCount: 1,
        createdAt: 1700000000000,
        sentAt: 1700000001000,
      });
      expect(records[1]).toMatchObject({
        id: 'delivery-2',
        channel: 'sms',
        status: 'failed',
        errorMessage: 'carrier rejected',
        attemptCount: 3,
        sentAt: undefined,
      });
    });

    it('returns an empty list when no deliveries have been recorded', async () => {
      queryMock.mockResolvedValue({ rows: [] } as never);

      await expect(getNotificationDeliveriesForTransaction('tx_unknown')).resolves.toEqual([]);
    });

    it('is exposed through the service layer with the same result', async () => {
      queryMock.mockResolvedValue({ rows: [deliveryRow()] } as never);

      const viaService = await getTransactionNotificationDeliveries('tx_status_1');
      const viaStore = await getNotificationDeliveriesForTransaction('tx_status_1');

      expect(viaService).toEqual(viaStore);
    });

    it('wraps database failures in NotificationDeliveryStoreError', async () => {
      const dbError = new Error('connection refused');
      queryMock.mockRejectedValue(dbError);

      await expect(getNotificationDeliveriesForTransaction('tx_status_1')).rejects.toBeInstanceOf(
        NotificationDeliveryStoreError,
      );
    });
  });

  describe('deduplication (not yet implemented)', () => {
    it.todo('does not create a second delivery for the same transaction, event and channel');
    it.todo('still records a delivery when the same event arrives for a different channel');
  });
});
