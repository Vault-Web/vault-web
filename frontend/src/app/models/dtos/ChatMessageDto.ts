import { ChatMessageReactionDto } from './ChatMessageReactionDto';
export interface ChatMessageDto {
  id?: number;
  content?: string;
  senderUsername?: string;
  groupId?: number | null;
  privateChatId?: number;
  timestamp: string;
  senderDeviceId?: string;
  e2eePayload?: string;
  clientMessageId?: string;
  reactions?: ChatMessageReactionDto[];
  editedAt?: string;
  edited?: boolean;
  editDeadline?: string;
  editAllowed?: boolean;
}
