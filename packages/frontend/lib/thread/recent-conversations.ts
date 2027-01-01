/** One of the person's Alia conversations as "Keep shopping" shows it. */
export interface RecentConversation {
  id: string;
  title: string;
  dateLabel: string;
}

/** How many of the person's conversations "Keep shopping" offers. */
export const RECENT_CONVERSATIONS = 12;

/**
 * The newest conversations Alia returned, in its order, labelled with the
 * time when they are from today and the date otherwise.
 */
export function recentConversations(
  conversations: ReadonlyArray<{ id: string; title: string; updatedAt: string | Date }>,
  locale: string,
  now: Date = new Date(),
): RecentConversation[] {
  return conversations.slice(0, RECENT_CONVERSATIONS).map((conversation) => {
    const updatedAt = new Date(conversation.updatedAt);
    const today = updatedAt.toDateString() === now.toDateString();
    return {
      id: conversation.id,
      title: conversation.title,
      dateLabel: new Intl.DateTimeFormat(
        locale,
        today ? { hour: 'numeric', minute: '2-digit' } : { month: 'long', day: 'numeric' },
      ).format(updatedAt),
    };
  });
}
