export interface ChatMessageEditedDto {
  messageId?: number;
  clientMessageId?: string;
  groupId?: number | null;
  privateChatId?: number | null;
  e2eePayload: string;
  senderDeviceId: string;
  editedAt?: string;
}
