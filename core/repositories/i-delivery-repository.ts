import { Delivery, DeliveryStatus, CreateDeliveryDTO, UpdateDeliveryDTO, DeliverySummaryItem, DeliveryRoomTotals } from "../entities/delivery";

export interface IDeliveryRepository {
  findById(id: string): Promise<Delivery | null>;
  findByShareToken(shareToken: string): Promise<Delivery | null>;
  listByWorkspaceId(workspaceId: string): Promise<Delivery[]>;
  listDeliveriesSummary?(workspaceId: string): Promise<DeliverySummaryItem[]>;
  listByClientId(clientId: string): Promise<Delivery[]>;
  /** Counts and size of the files a client room shows (delivery_room_totals). Service role only. */
  getRoomTotals?(deliveryId: string, options?: { includeUnconfirmed?: boolean }): Promise<DeliveryRoomTotals>;
  create(dto: CreateDeliveryDTO): Promise<Delivery>;
  /** With `workspaceId`, only a delivery of that workspace. Always pass it on a service-role repository. */
  update(id: string, data: UpdateDeliveryDTO, scope?: { workspaceId: string }): Promise<Delivery>;
  updateStatus(id: string, status: DeliveryStatus, approvedByName?: string): Promise<Delivery>;
  delete(id: string): Promise<void>;
}
