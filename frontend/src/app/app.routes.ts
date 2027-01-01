import { Routes } from '@angular/router';
import { LoginComponent } from './pages/login/login.component';
import { authGuard } from './auth.guard';
import { HomeComponent } from './pages/home/home.component';
import { RegisterComponent } from './pages/register/register.component';
import { CloudComponent } from './pages/cloud/cloud.component';
import { TrashComponent } from './pages/cloud/trash/trash.component';
import { DashboardComponent } from './pages/dashboard/dashboard.component';
import { PasswordManagerComponent } from './pages/password-manager/password-manager.component';
import { NotFoundComponent } from './pages/not-found/not-found.component';
import { ServerErrorComponent } from './pages/server-error/server-error.component';
import { SecurityActivityComponent } from './pages/security-activity/security-activity.component';
import { ShareComponent } from './pages/share/share.component';
import { SharedLinksComponent } from './pages/cloud/shared-links/shared-links.component';
import { ProjectsComponent } from './pages/projects/projects.component';
import { ShareTargetComponent } from './pages/share-target/share-target.component';
import { AccessTokensComponent } from './pages/access-tokens/access-tokens.component';

export const routes: Routes = [
  { path: 'projects', component: ProjectsComponent, canActivate: [authGuard] },
  { path: 'share-target', component: ShareTargetComponent },
  { path: 'login', component: LoginComponent, data: { hideNavbar: true } },
  { path: '', component: HomeComponent, canActivate: [authGuard] },
  {
    path: 'chats',
    redirectTo: '',
    pathMatch: 'full',
  },
  {
    path: 'chats/private/:id',
    component: HomeComponent,
    canActivate: [authGuard],
    data: { chatType: 'private' },
  },
  {
    path: 'chats/group/:id',
    component: HomeComponent,
    canActivate: [authGuard],
    data: { chatType: 'group' },
  },

  {
    path: 'dashboard',
    component: DashboardComponent,
    canActivate: [authGuard],
  },
  {
    path: 'passwords',
    component: PasswordManagerComponent,
    canActivate: [authGuard],
  },
  {
    path: 'security-activity',
    component: SecurityActivityComponent,
    canActivate: [authGuard],
  },
  {
    path: 'access-tokens',
    component: AccessTokensComponent,
    canActivate: [authGuard],
  },
  { path: 'password-manager', redirectTo: 'passwords', pathMatch: 'full' },
  {
    path: 'register',
    component: RegisterComponent,
    data: { hideNavbar: true },
  },
  {
    path: 'cloud',
    component: CloudComponent,
    canActivate: [authGuard],
    canDeactivate: [
      (component: CloudComponent) =>
        component.canDeactivate ? component.canDeactivate() : true,
    ],
  },
  { path: 'cloud/trash', component: TrashComponent, canActivate: [authGuard] },
  {
    path: 'cloud/shared',
    component: SharedLinksComponent,
    canActivate: [authGuard],
  },
  {
    path: 's/:token',
    component: ShareComponent,
    data: { hideNavbar: true },
  },
  {
    path: 'not-found',
    component: NotFoundComponent,
    data: { hideNavbar: true },
  },
  {
    path: 'error',
    component: ServerErrorComponent,
    data: { hideNavbar: true },
  },
  { path: '**', component: NotFoundComponent, data: { hideNavbar: true } },
];
