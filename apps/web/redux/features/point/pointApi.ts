import { baseApi } from "@/redux/api/baseApi";
import { IDEMPOTENCY_HEADER } from "@/lib/idempotency";
import { orderTag, ordersTag, payLaterTag } from "@/redux/features/order/orderTags";
import { partnerTag } from "@/redux/features/partner/partnerAreaApi";
import { listTag as partnersTag } from "@/redux/features/partner/partnersApi";
import { chargesTag, configTag, terminalsTag, type PointArea } from "@/redux/features/point/pointTags";
import type {
  AnyPointCharge,
  PointBatchCharge,
  PointBatchInput,
  PointCharge,
  PointChargeInput,
  PointConfig,
  PointSettingsInput,
  PointTerminalListing,
} from "@react-menu/contracts";

// Callers name the area and the charges tag through the API too.
export { chargesTag, type PointArea };

const areaPath = (storeId: string, area?: PointArea) => `stores/${storeId}${area === "partner" ? "/partner" : ""}`;
const ordersPath = (storeId: string, area?: PointArea) => `${areaPath(storeId, area)}/orders`;

/** `orderId` null: a charge for several orders (ADR 0031). */
type ChargeArg = { storeId: string; orderId: string | null; paymentId: string; area?: PointArea };

const chargePath = ({ storeId, orderId, paymentId, area }: ChargeArg) =>
  orderId
    ? `${ordersPath(storeId, area)}/${orderId}/point-charges/${paymentId}`
    : `stores/${storeId}/point/batches/${paymentId}`;

/** Mercado Pago Point card machines (ADR 0020). */
export const pointApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    /** What the POS needs: the machines on and how they charge. */
    getPointConfig: build.query<PointConfig, string>({
      query: (storeId) => `stores/${storeId}/point`,
      providesTags: (_res, _err, storeId) => [configTag(storeId)],
    }),
    /** Every machine of the Mercado Pago account (managers). */
    getPointTerminals: build.query<PointTerminalListing[], string>({
      query: (storeId) => `stores/${storeId}/point/terminals`,
      providesTags: (_res, _err, storeId) => [terminalsTag(storeId)],
      extraOptions: { quiet: true },
    }),
    /**
     * Each change sends the whole setting: the screen updates at once (the
     * next change builds on it, not on a stale copy) and goes back if it fails.
     */
    updatePointSettings: build.mutation<PointConfig, { storeId: string; input: PointSettingsInput }>({
      query: ({ storeId, input }) => ({ url: `stores/${storeId}/point/settings`, method: "PUT", body: input }),
      async onQueryStarted({ storeId, input }, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          pointApi.util.updateQueryData("getPointConfig", storeId, (draft) => {
            Object.assign(draft, input);
          })
        );
        try {
          await queryFulfilled;
        } catch {
          patch.undo();
        }
      },
    }),
    enablePointTerminal: build.mutation<PointConfig, { storeId: string; terminalId: string; name: string }>({
      query: ({ storeId, terminalId, name }) => ({
        url: `stores/${storeId}/point/terminals`,
        method: "POST",
        body: { terminalId, name },
      }),
      invalidatesTags: (_res, _err, { storeId }) => [configTag(storeId), terminalsTag(storeId)],
    }),
    disablePointTerminal: build.mutation<void, { storeId: string; terminalId: string }>({
      query: ({ storeId, terminalId }) => ({
        url: `stores/${storeId}/point/terminals/${encodeURIComponent(terminalId)}`,
        method: "DELETE",
      }),
      invalidatesTags: (_res, _err, { storeId }) => [configTag(storeId), terminalsTag(storeId)],
    }),
    /** Lends a machine to a partner (ADR 0024), or gives it back (`partnerId: null`). */
    assignPointTerminal: build.mutation<void, { storeId: string; terminalId: string; partnerId: string | null }>({
      query: ({ storeId, terminalId, partnerId }) => ({
        url: `stores/${storeId}/point/terminals/${encodeURIComponent(terminalId)}/partner`,
        method: "PUT",
        body: { partnerId },
      }),
      invalidatesTags: (_res, _err, { storeId }) => [
        configTag(storeId),
        terminalsTag(storeId),
        partnersTag(storeId),
      ],
    }),

    /** Sends the order's total to a machine. */
    chargeOnPoint: build.mutation<
      PointCharge,
      { storeId: string; orderId: string; input: PointChargeInput; idempotencyKey: string; area?: PointArea }
    >({
      query: ({ storeId, orderId, input, idempotencyKey, area }) => ({
        url: `${ordersPath(storeId, area)}/${orderId}/point-charges`,
        method: "POST",
        body: input,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      }),
      invalidatesTags: (_res, _err, { storeId, area }) => [chargesTag(storeId, area)],
      extraOptions: { quiet: true },
    }),
    /** Managers: several "pagar depois" orders of a customer on one charge (ADR 0031). */
    chargeTogetherOnPoint: build.mutation<
      PointBatchCharge,
      { storeId: string; input: PointBatchInput; idempotencyKey: string }
    >({
      query: ({ storeId, input, idempotencyKey }) => ({
        url: `stores/${storeId}/point/batches`,
        method: "POST",
        body: input,
        headers: { [IDEMPOTENCY_HEADER]: idempotencyKey },
      }),
      // Refused: what they owe changed, so the list is read again too.
      invalidatesTags: (_res, err, { storeId }) => [chargesTag(storeId), ...(err ? [payLaterTag(storeId)] : [])],
      extraOptions: { quiet: true },
    }),
    /** Charges waiting on the store's machines; `check` asks Mercado Pago about each. */
    getPendingPointCharges: build.query<AnyPointCharge[], { storeId: string; check?: boolean; area?: PointArea }>({
      query: ({ storeId, check, area }) =>
        `${areaPath(storeId, area)}/point/charges${check ? "?check=1" : ""}`,
      providesTags: (_res, _err, { storeId, area }) => [chargesTag(storeId, area)],
      extraOptions: { quiet: true, background: true },
    }),
    /** The charge while it waits; `check` also asks Mercado Pago. */
    getPointCharge: build.query<AnyPointCharge, ChargeArg & { check?: boolean }>({
      query: ({ check, ...charge }) => `${chargePath(charge)}${check ? "?check=1" : ""}`,
      // Followed by polling: an answer never stays cached for later.
      keepUnusedDataFor: 0,
      extraOptions: { quiet: true, background: true },
    }),
    cancelPointCharge: build.mutation<AnyPointCharge, ChargeArg>({
      query: (charge) => ({ url: `${chargePath(charge)}/cancel`, method: "POST" }),
      invalidatesTags: (_res, _err, { storeId, area }) => [chargesTag(storeId, area)],
      extraOptions: { quiet: true },
    }),
    simulatePointCharge: build.mutation<AnyPointCharge, ChargeArg & { approve: boolean }>({
      query: ({ approve, ...charge }) => ({
        url: `${chargePath(charge)}/simulate`,
        method: "POST",
        body: { approve },
      }),
      invalidatesTags: (_res, _err, { storeId, orderId, area }) => [
        ordersTag(storeId),
        ...(orderId ? [orderTag(orderId)] : [payLaterTag(storeId)]),
        chargesTag(storeId, area),
        partnerTag(storeId, "orders"),
      ],
    }),
  }),
});

export const {
  useGetPointConfigQuery,
  useGetPointTerminalsQuery,
  useUpdatePointSettingsMutation,
  useEnablePointTerminalMutation,
  useDisablePointTerminalMutation,
  useAssignPointTerminalMutation,
  useChargeOnPointMutation,
  useChargeTogetherOnPointMutation,
  useLazyGetPointChargeQuery,
  useGetPendingPointChargesQuery,
  useCancelPointChargeMutation,
  useSimulatePointChargeMutation,
} = pointApi;
