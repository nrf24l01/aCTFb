package instances

import (
	"context"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
)

// ModuleAuthorizerAdapter implements project.ModuleAuthorizer on the live
// authorizer: the caller must hold module.tasks.manage on the exact
// board/module pair (or platform deployment-template publish, which grants
// platform staff the same reach).
type ModuleAuthorizerAdapter struct {
	authz authorization.Authorizer
}

// NewModuleAuthorizerAdapter wires the adapter.
func NewModuleAuthorizerAdapter(authz authorization.Authorizer) *ModuleAuthorizerAdapter {
	if authz == nil {
		return nil
	}
	return &ModuleAuthorizerAdapter{authz: authz}
}

// CanManageModule checks the target board/module authorization.
func (a *ModuleAuthorizerAdapter) CanManageModule(ctx context.Context, actor authorization.Principal, boardID, moduleID uuid.UUID) (bool, error) {
	if a == nil || a.authz == nil {
		return false, nil
	}
	moduleIDCopy := moduleID
	decision, err := a.authz.Authorize(ctx, actor, authorization.PermissionModuleTasksManage, authorization.Scope{
		BoardID:  boardID,
		ModuleID: &moduleIDCopy,
	})
	if err != nil {
		return false, err
	}
	return decision.Allowed, nil
}
