import type {
  AssistantAdminOverview,
  AssistantAdminUsage,
  AssistantFeedbackDetail,
  AssistantFeedbackReviewInput,
  AssistantFeedbackRow,
} from "@react-menu/contracts";
import { baseApi } from "@/redux/api/baseApi";
import { buildListUrl, type StoreScopedListArg } from "@/redux/api/listQueryParams";
import type { PaginatedList } from "@/types/paginated-list";

/** Every rating of Pipo (lists, numbers, one rating's detail). */
const feedbackTag = { type: "Admin" as const, id: "assistant-feedback" };
/** One rating's detail. */
const ratingTag = (id: string) => ({ type: "Admin" as const, id: `assistant-feedback-${id}` });

/** The admin's lists take the table's arguments, without a store. */
export type AdminListArg = Omit<StoreScopedListArg, "storeId">;

/** Super users: Pipo's ratings, their review and usage of every store (`/admin/assistant`). */
export const adminAssistantApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getAssistantAdminOverview: build.query<AssistantAdminOverview, number>({
      query: (days) => `admin/assistant/overview?days=${days}`,
      providesTags: [feedbackTag],
    }),
    getAssistantAdminUsage: build.query<AssistantAdminUsage, number>({
      query: (days) => `admin/assistant/usage?days=${days}`,
    }),
    getAssistantFeedbackPage: build.query<PaginatedList<AssistantFeedbackRow>, AdminListArg>({
      query: ({ filters, pagination, sort, facets }) => {
        // The table's search column is the question: the API searches the question and the comment.
        const { question, ...rest } = filters ?? {};
        return buildListUrl("admin/assistant/feedback", {
          facets,
          filters: { ...rest, search: question },
          pagination: { page: pagination?.page ?? 1, pageSize: pagination?.pageSize },
          sort: sort?.slice(0, 1),
        });
      },
      providesTags: [feedbackTag],
    }),
    getAssistantFeedback: build.query<AssistantFeedbackDetail, string>({
      query: (id) => `admin/assistant/feedback/${id}`,
      providesTags: (_res, _err, id) => [ratingTag(id)],
      // The sheet says "Avaliação não encontrada" itself (one deleted, an old link).
      extraOptions: { quiet: true },
    }),
    reviewAssistantFeedback: build.mutation<AssistantFeedbackDetail, { id: string; data: AssistantFeedbackReviewInput }>({
      query: ({ id, data }) => ({ url: `admin/assistant/feedback/${id}`, method: "PATCH", body: data }),
      invalidatesTags: (_res, _err, { id }) => [feedbackTag, ratingTag(id)],
    }),
    deleteAssistantFeedback: build.mutation<void, string>({
      query: (id) => ({ url: `admin/assistant/feedback/${id}`, method: "DELETE" }),
      invalidatesTags: [feedbackTag],
    }),
  }),
});

export const {
  useGetAssistantAdminOverviewQuery,
  useGetAssistantAdminUsageQuery,
  useGetAssistantFeedbackPageQuery,
  useGetAssistantFeedbackQuery,
  useReviewAssistantFeedbackMutation,
  useDeleteAssistantFeedbackMutation,
} = adminAssistantApi;
