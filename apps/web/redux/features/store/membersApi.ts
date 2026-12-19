import type { PartnerInput, PartnerMemberRole, StoreMember, StoreRole } from "@react-menu/contracts";
import { baseApi } from "@/redux/api/baseApi";
import { listTag as partnersListTag } from "@/redux/features/partner/partnersApi";
import { membersTag } from "@/redux/features/store/storeTags";


/** The store's team (managers only). */
export const membersApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getMembers: build.query<StoreMember[], string>({
      query: (storeId) => `stores/${storeId}/members`,
      providesTags: (_res, _err, storeId) => [membersTag(storeId)],
    }),
    addMember: build.mutation<
      StoreMember & { invited: boolean },
      {
        storeId: string;
        /** Role `partner` (ADR 0024): an existing partner or one created with the invite. */
        data: {
          email: string;
          name?: string;
          role: StoreRole;
          partnerId?: string;
          newPartner?: PartnerInput;
          partnerRole?: PartnerMemberRole;
        };
      }
    >({
      query: ({ storeId, data }) => ({ url: `stores/${storeId}/members`, method: "POST", body: data }),
      invalidatesTags: (_res, _err, { storeId }) => [membersTag(storeId), partnersListTag(storeId)],
    }),
    updateMemberRole: build.mutation<
      StoreMember,
      { storeId: string; userId: string; role: StoreRole; partnerRole?: PartnerMemberRole }
    >({
      query: ({ storeId, userId, role, partnerRole }) => ({
        url: `stores/${storeId}/members/${userId}`,
        method: "PUT",
        body: { role, partnerRole },
      }),
      invalidatesTags: (_res, _err, { storeId }) => [membersTag(storeId)],
    }),
    resendInvite: build.mutation<void, { storeId: string; userId: string }>({
      query: ({ storeId, userId }) => ({ url: `stores/${storeId}/members/${userId}/invite`, method: "POST" }),
      // A new link: the list shows its new expiry.
      invalidatesTags: (_res, _err, { storeId }) => [membersTag(storeId)],
    }),
    setMemberAccess: build.mutation<StoreMember, { storeId: string; userId: string; enabled: boolean }>({
      query: ({ storeId, userId, enabled }) => ({
        url: `stores/${storeId}/members/${userId}/access`,
        method: "PUT",
        body: { enabled },
      }),
      invalidatesTags: (_res, _err, { storeId }) => [membersTag(storeId)],
    }),
    revokeMemberSessions: build.mutation<{ ended: number }, { storeId: string; userId: string }>({
      query: ({ storeId, userId }) => ({ url: `stores/${storeId}/members/${userId}/sessions`, method: "DELETE" }),
      invalidatesTags: (_res, _err, { storeId }) => [membersTag(storeId)],
    }),
    removeMember: build.mutation<void, { storeId: string; userId: string }>({
      query: ({ storeId, userId }) => ({ url: `stores/${storeId}/members/${userId}`, method: "DELETE" }),
      invalidatesTags: (_res, _err, { storeId }) => [membersTag(storeId)],
    }),
  }),
});

export const {
  useGetMembersQuery,
  useAddMemberMutation,
  useUpdateMemberRoleMutation,
  useRemoveMemberMutation,
  useResendInviteMutation,
  useSetMemberAccessMutation,
  useRevokeMemberSessionsMutation,
} = membersApi;
