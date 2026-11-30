import { Delivery, DeliveryStatus, CreateDeliveryDTO, UpdateDeliveryDTO, DeliverySummaryItem } from "../entities/delivery";

export interface IDeliveryRepository {
  findById(id: string): Promise<Delivery | null>;
  findByShareToken(shareToken: string): Promise<Delivery | null>;
  listByWorkspaceId(workspaceId: string): Promise<Delivery[]>;
  listDeliveriesSummary?(workspaceId: string): Promise<DeliverySummaryItem[]>;
  listByClientId(clientId: string): Promise<Delivery[]>;
  create(dto: CreateDeliveryDTO): Promise<Delivery>;
  /** With `workspaceId`, only a delivery of that workspace. Always pass it on a service-role repository. */
  update(id: string, data: UpdateDeliveryDTO, scope?: { workspaceId: string }): Promise<Delivery>;
  updateStatus(id: string, status: DeliveryStatus, approvedByName?: string): Promise<Delivery>;
  delete(id: string): Promise<void>;
}
