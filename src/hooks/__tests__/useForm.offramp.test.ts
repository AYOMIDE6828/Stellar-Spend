import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { offrampRequestSchema } from '@/lib/validators/schemas';
import { useForm } from '../useForm';

const initialValues = {
  amount: '25',
  currency: 'NGN',
  beneficiary: { institution: 'Bank', accountIdentifier: '0123456789', currency: 'NGN' },
  feeMethod: 'USDC',
  fromAddress: 'G' + 'A'.repeat(55),
  toAddress: '0x' + '1'.repeat(40),
};

describe('Off-ramp form transitions', () => {
  it('blocks invalid input, then submits only the corrected request', async () => {
    const onSubmit = vi.fn();
    const onSuccess = vi.fn();
    const { result } = renderHook(() =>
      useForm({ initialValues, schema: offrampRequestSchema, onSubmit, onSuccess }),
    );

    act(() => result.current.setFieldValue('amount', '0'));
    await act(async () => {
      expect(await result.current.submit()).toBe(false);
    });
    expect(result.current.errors.amount).toBeTruthy();
    expect(result.current.isSubmitting).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();

    act(() => result.current.setFieldValue('amount', '12.50'));
    await act(async () => {
      expect(await result.current.submit()).toBe(true);
    });
    expect(result.current.errors).toEqual({});
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith({ ...initialValues, amount: '12.50' });
  });

  it('keeps edits while submitting and after failure, then resets to a clean draft', async () => {
    let rejectRequest!: (reason: Error) => void;
    const pending = new Promise<void>((_, reject) => {
      rejectRequest = reject;
    });
    const onSuccess = vi.fn();
    const { result } = renderHook(() =>
      useForm({
        initialValues,
        schema: offrampRequestSchema,
        onSubmit: () => pending,
        onSuccess,
      }),
    );

    act(() => result.current.setFieldValue('feeMethod', 'XLM'));
    let submission!: Promise<boolean>;
    act(() => {
      submission = result.current.submit();
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));
    expect(result.current.values.feeMethod).toBe('XLM');
    expect(result.current.submitError).toBeNull();

    await act(async () => {
      rejectRequest(new Error('Payout unavailable'));
      expect(await submission).toBe(false);
    });
    expect(result.current.isSubmitting).toBe(false);
    expect(result.current.submitError).toBe('Payout unavailable');
    expect(result.current.values.feeMethod).toBe('XLM');
    expect(onSuccess).not.toHaveBeenCalled();

    act(() => result.current.reset());
    expect(result.current.values).toEqual(initialValues);
    expect(result.current.isDirty).toBe(false);
    expect(result.current.touched).toEqual({});
    expect(result.current.submitError).toBeNull();
  });
});
