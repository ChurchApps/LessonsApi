export interface IPermission {
  contentType: string;
  action: string;
  apiName?: string;
}

// The claims MembershipApi puts in the token.
export interface PrincipalDetails {
  jwt?: string;
  id?: string;
  churchId?: string;
  permissions?: string[];
  apiName?: string;
  email?: string;
  personId?: string;
  firstName?: string;
  lastName?: string;
  membershipStatus?: string;
  groupIds?: string[];
  leaderGroupIds?: string[];
  [key: string]: unknown;
}

export class Principal {
  constructor(public details: PrincipalDetails) {}
}

export class AuthenticatedUser {
  id: string;
  churchId: string;
  email: string;
  apiName: string;
  permissions: string[];
  personId: string;
  firstName: string;
  lastName: string;
  membershipStatus?: string;
  groupIds?: string[];
  leaderGroupIds?: string[];
  jwt: string;

  constructor(principal: Principal) {
    const d = principal.details;
    this.jwt = d.jwt || "";
    this.id = d.id || "";
    this.churchId = d.churchId || "";
    this.permissions = d.permissions || [];
    this.apiName = d.apiName || "";
    this.email = d.email || "";
    this.personId = d.personId || "";
    this.firstName = d.firstName || "";
    this.lastName = d.lastName || "";
    this.membershipStatus = d.membershipStatus;
    this.groupIds = d.groupIds || [];
    this.leaderGroupIds = d.leaderGroupIds || [];
  }

  checkAccess({ apiName, contentType, action }: IPermission) {
    const key = (apiName ? apiName + "_" : "") + contentType + "__" + action;
    return this.permissions.some(p => p === key);
  }
}
