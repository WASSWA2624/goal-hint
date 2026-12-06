export const communicationPriorities = ["urgent", "high", "normal", "low"] as const;
export type CommunicationPriority = typeof communicationPriorities[number];
export const communicationPriorityRank: Record<CommunicationPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
