/** Produced only by a connector interpreting an authorization response for a resource it pinned. */
export class ResourceAccessDenied extends Error {
  constructor(readonly service: string, readonly resourceId: string, readonly status: 401 | 403) {
    super(status === 401 ? "The service requires this account to sign in again." : "The service denied access to the requested resource.");
  }
  observation() {
    return { kind: "denied", operation: "read", service: this.service, resourceId: this.resourceId,
      denial: this.status === 401 ? "reauthorization_required" : "resource_permission_required" };
  }
}
