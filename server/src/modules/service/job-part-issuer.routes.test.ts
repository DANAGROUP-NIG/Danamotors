import type { Request, RequestHandler, Response } from "express";
import inventoryRoutes from "../inventory/inventory.routes";
import requisitionRoutes from "../requisition/requisition.routes";
import { jobPartsCheckRoutes } from "./job-parts-check.routes";
import serviceRoutes from "./service.routes";
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLES,
} from "../../shared/constants/roles";

type RouteLayer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: { handle: RequestHandler }[];
  };
};

it.each([
  [inventoryRoutes, "post", "/issuances", PERMISSIONS.PARTISSUANCE_CREATE],
  [requisitionRoutes, "post", "/requisitions", PERMISSIONS.REQUISITION_CREATE],
  [jobPartsCheckRoutes, "get", "/to-issue", PERMISSIONS.PARTISSUANCE_CREATE],
  [serviceRoutes, "get", "/parts-to-issue", PERMISSIONS.PARTISSUANCE_CREATE],
] as const)(
  "enforces the job part issuer role on %s %s %s",
  (router, method, path, permission) => {
    const route = (router.stack as RouteLayer[]).find(
      (layer) => layer.route?.path === path && layer.route.methods[method],
    )?.route;
    if (!route) throw new Error(`Missing route: ${method} ${path}`);

    const roleGuard = route.stack[0].handle;
    const permissionGuard = route.stack[1].handle;
    const response = {} as Response;
    const request = (role: string, permissions: readonly string[]) =>
      ({ user: { role, permissions } }) as unknown as Request;

    for (const role of [
      ROLES.SERVICE_ADVISOR,
      ROLES.WORKSHOP_MANAGER,
      ROLES.TECHNICIAN,
      "Custom",
    ]) {
      const next = jest.fn();
      expect(() =>
        roleGuard(request(role, [permission]), response, next),
      ).toThrow(expect.objectContaining({ statusCode: 403 }));
      expect(next).not.toHaveBeenCalled();
    }

    for (const role of [
      ROLES.BRANCH_STORE_MANAGER,
      ROLES.GENERAL_STORE_MANAGER,
      ROLES.ADMIN,
      ROLES.SUPER_ADMIN,
    ]) {
      const next = jest.fn();
      const req = request(role, ROLE_PERMISSIONS[role]);
      roleGuard(req, response, () => permissionGuard(req, response, next));
      expect(next).toHaveBeenCalledTimes(1);
    }
  },
);
