import { describe, it, expect, vi, beforeEach } from "vitest";
import { WorkspaceService } from "@/core/services/workspace.service";
import type {
  IWorkspaceRepository,
  IWorkspaceFeaturesRepository,
} from "@/core/repositories/workspace.repository";
import type { ISubscriptionRepository } from "@/core/repositories/subscription.repository";
import type { IPlanRepository } from "@/core/repositories/plan.repository";
import type { IWorkspaceMemberRepository } from "@/core/repositories/workspace-member.repository";
import type { Workspace } from "@/core/entities/workspace";

describe("core/services/WorkspaceService", () => {
  let workspaceRepo: Partial<IWorkspaceRepository>;
  let featuresRepo: Partial<IWorkspaceFeaturesRepository>;
  let subscriptionRepo: Partial<ISubscriptionRepository>;
  let planRepo: Partial<IPlanRepository>;
  let memberRepo: Partial<IWorkspaceMemberRepository>;
  let service: WorkspaceService;

  const mockWorkspace: Workspace = {
    id: "ws_owned",
    ownerId: "user_123",
    brandName: "Original Studio",
    slug: "original-studio",
    accentColor: "#f5551d",
    defaultLanguage: "ar",
    accountType: "individual",
    storageUsedBytes: 0,
    createdAt: new Date("2026-01-01").toISOString(),
    updatedAt: new Date("2026-01-01").toISOString(),
  };

  const starterPlan = {
    id: "plan_starter",
    slug: "starter",
    isActive: true,
    currency: "USD",
    features: { client_links: 1, team_seats: 1 },
  };

  const studioPlan = {
    id: "plan_studio",
    slug: "studio",
    isActive: true,
    currency: "USD",
    features: { client_links: -1, team_seats: 5 },
  };

  const basicPlan = { ...starterPlan, id: "plan_basic", slug: "basic" };
  const studioYearlyPlan = { ...studioPlan, id: "plan_studio_yearly", slug: "studio-yearly" };

  beforeEach(() => {
    workspaceRepo = {
      findById: vi.fn().mockImplementation((id) =>
        Promise.resolve(id === "ws_owned" ? mockWorkspace : null)
      ),
      findByOwnerId: vi.fn().mockResolvedValue(null),
      findBySlug: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation((dto) =>
        Promise.resolve({ id: "ws_new", ...dto, createdAt: new Date(), updatedAt: new Date() })
      ),
      listByOwnerId: vi.fn().mockResolvedValue([mockWorkspace]),
      listByIds: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockImplementation((id, data) =>
        Promise.resolve({ ...mockWorkspace, ...data })
      ),
    };

    featuresRepo = {
      findByWorkspaceId: vi.fn().mockResolvedValue({
        workspaceId: "ws_owned",
        features: starterPlan.features,
      } as any),
      upsertFeatures: vi.fn().mockResolvedValue({} as any),
    };

    subscriptionRepo = {
      create: vi.fn().mockResolvedValue({ id: "sub_new" } as any),
      findByWorkspaceId: vi.fn().mockResolvedValue(null),
    };

    planRepo = {
      findBySlug: vi.fn().mockImplementation((slug) => {
        if (slug === "starter") return Promise.resolve(starterPlan);
        if (slug === "studio") return Promise.resolve(studioPlan);
        return Promise.resolve(null);
      }),
      listAllPlans: vi.fn().mockResolvedValue([starterPlan, basicPlan, studioPlan, studioYearlyPlan]),
    };

    memberRepo = {
      addMember: vi.fn().mockResolvedValue({} as any),
      listByUserId: vi.fn().mockResolvedValue([]),
    };

    service = new WorkspaceService(
      workspaceRepo as IWorkspaceRepository,
      featuresRepo as IWorkspaceFeaturesRepository,
      subscriptionRepo as ISubscriptionRepository,
      planRepo as IPlanRepository,
      memberRepo as IWorkspaceMemberRepository
    );
  });

  describe("getOrCreateWorkspace", () => {
    it("returns existing workspace if owner already has one", async () => {
      vi.mocked(workspaceRepo.findByOwnerId!).mockResolvedValue(mockWorkspace);

      const ws = await service.getOrCreateWorkspace("user_123");
      expect(ws.id).toBe("ws_owned");
      expect(workspaceRepo.create).not.toHaveBeenCalled();
    });

    it("creates a new workspace with starter plan and features if none exists", async () => {
      const ws = await service.getOrCreateWorkspace("user_new", "Creative Agency");

      expect(ws.id).toBe("ws_new");
      expect(ws.brandName).toBe("Creative Agency");
      expect(ws.slug).toBe("creative-agency");
      expect(subscriptionRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: "ws_new",
          planId: "plan_starter",
        })
      );
      // Redundant snapshot copy to workspace_features is omitted (SSOT via subscriptions -> plans)
      expect(featuresRepo.upsertFeatures).not.toHaveBeenCalled();
    });

    it("leaves nothing behind when the owner can't be added", async () => {
      workspaceRepo.delete = vi.fn().mockResolvedValue(undefined);
      vi.mocked(memberRepo.addMember!).mockRejectedValue(new Error("db down"));
      await expect(service.getOrCreateWorkspace("user_new", "Studio")).rejects.toThrow("db down");
      expect(workspaceRepo.delete).toHaveBeenCalledWith("ws_new");
      expect(subscriptionRepo.create).not.toHaveBeenCalled();
    });

    it("looks for an existing workspace and a free address as the server, and writes as the server", async () => {
      const server = {
        findByOwnerId: vi.fn().mockResolvedValue(mockWorkspace),
        findBySlug: vi.fn().mockResolvedValueOnce({ id: "someone_elses" }).mockResolvedValue(null),
        listByOwnerId: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({ ...mockWorkspace, id: "ws_server" }),
      };
      const serverMembers = { addMember: vi.fn().mockResolvedValue({}) };
      const scoped = new WorkspaceService(
        workspaceRepo as IWorkspaceRepository,
        featuresRepo as IWorkspaceFeaturesRepository,
        subscriptionRepo as ISubscriptionRepository,
        planRepo as IPlanRepository,
        memberRepo as IWorkspaceMemberRepository,
        server as unknown as IWorkspaceRepository,
        serverMembers as unknown as IWorkspaceMemberRepository
      );
      // The caller's own session sees no workspace: they mustn't get a second one.
      expect((await scoped.getOrCreateWorkspace("user_123")).id).toBe("ws_owned");
      expect(server.create).not.toHaveBeenCalled();

      server.findByOwnerId.mockResolvedValue(null);
      await scoped.getOrCreateWorkspace("user_new", "My Studio");
      expect(server.create).toHaveBeenCalledWith(expect.objectContaining({ ownerId: "user_new", slug: "my-studio-1" }));
      expect(serverMembers.addMember).toHaveBeenCalledWith("ws_server", "user_new", "owner");
      expect(workspaceRepo.create).not.toHaveBeenCalled();
      expect(memberRepo.addMember).not.toHaveBeenCalled();
    });

    it("resolves slug collisions by appending a counter", async () => {
      // First slug check hits existing, second returns null
      vi.mocked(workspaceRepo.findBySlug!)
        .mockResolvedValueOnce({ id: "ws_existing" } as any)
        .mockResolvedValueOnce(null);

      const ws = await service.getOrCreateWorkspace("user_new", "My Studio");
      expect(ws.slug).toBe("my-studio-1");
    });

    it("never gives a studio a slug one of the site's own routes uses", async () => {
      expect((await service.getOrCreateWorkspace("user_r", "R")).slug).toBe("r-1");
      expect((await service.getOrCreateWorkspace("user_admin", "Admin")).slug).toBe("admin-1");
      expect((await service.getOrCreateWorkspace("user_deliver", "Deliver!")).slug).toBe("deliver-1");
    });
  });

  describe("getUserWorkspaces", () => {
    it("aggregates owned and collaborating workspaces", async () => {
      const memberWs: Workspace = {
        id: "ws_collab",
        ownerId: "other_user",
        brandName: "Partner Studio",
        slug: "partner-studio",
        defaultLanguage: "en",
        accountType: "studio",
        storageUsedBytes: 0,
        createdAt: new Date("2026-02-01").toISOString(),
        updatedAt: new Date("2026-02-01").toISOString(),
      };

      vi.mocked(memberRepo.listByUserId!).mockResolvedValue([
        { workspaceId: "ws_collab", userId: "user_123", role: "editor" } as any,
      ]);
      vi.mocked(workspaceRepo.listByIds!).mockResolvedValue([memberWs]);

      const list = await service.getUserWorkspaces("user_123");
      expect(list).toHaveLength(2);
      expect(list.map((w) => w.id)).toContain("ws_owned");
      expect(list.map((w) => w.id)).toContain("ws_collab");
    });
  });

  describe("createTeamWorkspace and checkTeamWorkspaceEligibility", () => {
    const onPlan = (planId: string, status = "active") =>
      vi.mocked(subscriptionRepo.findByWorkspaceId!).mockResolvedValue({ planId, status } as any);

    it.each([
      ["no subscription", null],
      ["the free plan", ["plan_starter", "active"]],
      ["a paid solo plan", ["plan_basic", "active"]],
      ["a studio trial, which would start the next one", ["plan_studio", "trialing"]],
      ["an unpaid studio plan", ["plan_studio", "past_due"]],
      ["a canceled studio plan", ["plan_studio", "canceled"]],
    ])("refuses another workspace with %s", async (_label, sub) => {
      if (sub) onPlan(sub[0], sub[1]);
      expect(await service.checkTeamWorkspaceEligibility("user_123")).toMatchObject({ eligible: false, blocker: "plan" });
      await expect(service.createTeamWorkspace("user_123", "Acme")).rejects.toThrow(/plan/);
      expect(workspaceRepo.create).not.toHaveBeenCalled();
      expect(subscriptionRepo.create).not.toHaveBeenCalled();
    });

    it("allows the yearly studio plan, on any of the owner's workspaces", async () => {
      vi.mocked(workspaceRepo.listByOwnerId!).mockResolvedValue([mockWorkspace, { ...mockWorkspace, id: "ws_2" }]);
      vi.mocked(subscriptionRepo.findByWorkspaceId!).mockImplementation(async (id) =>
        (id === "ws_2" ? { planId: "plan_studio_yearly", status: "active" } : null) as any
      );
      expect((await service.checkTeamWorkspaceEligibility("user_123")).eligible).toBe(true);
    });

    it("doesn't count a workspace the user is only a member of", async () => {
      vi.mocked(workspaceRepo.listByOwnerId!).mockResolvedValue([]);
      onPlan("plan_studio");
      expect((await service.checkTeamWorkspaceEligibility("user_123")).blocker).toBe("plan");
    });

    it("stops at six workspaces", async () => {
      onPlan("plan_studio");
      vi.mocked(workspaceRepo.listByOwnerId!).mockResolvedValue(
        Array.from({ length: 6 }, (_, i) => ({ ...mockWorkspace, id: `t${i}` }))
      );
      expect(await service.checkTeamWorkspaceEligibility("user_123")).toMatchObject({ eligible: false, blocker: "limit" });
    });

    it("creates another workspace on the free plan, without a trial", async () => {
      onPlan("plan_studio");
      const eligibility = await service.checkTeamWorkspaceEligibility("user_123");
      expect(eligibility.eligible).toBe(true);

      const teamWs = await service.createTeamWorkspace("user_123", "Acme Production");
      expect(teamWs.id).toBe("ws_new");
      expect(workspaceRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          ownerId: "user_123",
          brandName: "Acme Production",
        })
      );

      // Free and active: no trial, whatever the owner's plan
      expect(subscriptionRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: "ws_new",
          planId: "plan_starter",
          status: "active",
          trialEndsAt: null,
        })
      );

      // Redundant snapshot copy to workspace_features is omitted (SSOT via subscriptions -> plans)
      expect(featuresRepo.upsertFeatures).not.toHaveBeenCalled();
    });
  });
});
