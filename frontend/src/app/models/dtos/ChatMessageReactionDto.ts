export type ReactionAction = 'ADD' | 'REMOVE';
export interface ChatMessageReactionDto {
  messageId?: number;
  clientMessageId?: string;
  groupId?: number | null;
  privateChatId?: number | null;
  senderUsername?: string;
  action: ReactionAction;
  reactionKey: string;
  e2eePayload?: string;
  senderDeviceId?: string;
  createdAt?: string;
}
