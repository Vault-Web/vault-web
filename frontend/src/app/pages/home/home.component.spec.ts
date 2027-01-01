/// <reference types="jasmine" />

import { NO_ERRORS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  Data,
  ParamMap,
  Router,
  convertToParamMap,
} from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { UiToastService } from '../../core/services/ui-toast.service';
import { GroupDto } from '../../models/dtos/GroupDto';
import { PrivateChatDto } from '../../models/dtos/PrivateChatDto';
import { UserDto } from '../../models/dtos/UserDto';
import { AuthService } from '../../services/auth.service';
import { GroupService } from '../../services/group.service';
import { PrivateChatService } from '../../services/private-chat.service';
import { UserService } from '../../services/user.service';
import { PrivateChatDialogComponent } from '../private-chat-dialog/private-chat-dialog.component';
import { HomeComponent } from './home.component';

describe('HomeComponent chat route persistence', () => {
  let fixture: ComponentFixture<HomeComponent>;
  let component: HomeComponent;
  let routeData$: BehaviorSubject<Data>;
  let routeParams$: BehaviorSubject<ParamMap>;
  let routeQueryParams$: BehaviorSubject<ParamMap>;
  let router: jasmine.SpyObj<Router>;
  let toast: jasmine.SpyObj<UiToastService>;
  let privateChatService: jasmine.SpyObj<PrivateChatService>;
  let groupService: jasmine.SpyObj<GroupService>;
  let userService: jasmine.SpyObj<UserService>;

  const sampleUsers: UserDto[] = [
    { id: 1, username: 'alice' } as UserDto,
    { id: 2, username: 'bob' } as UserDto,
  ];
  const samplePrivateChats: PrivateChatDto[] = [
    { id: 10, username1: 'alice', username2: 'bob' } as PrivateChatDto,
  ];
  const sampleGroups: GroupDto[] = [
    { id: 20, name: 'Team', description: 'Core' } as GroupDto,
  ];

  beforeEach(async () => {
    routeData$ = new BehaviorSubject<Data>({});
    routeParams$ = new BehaviorSubject<ParamMap>(convertToParamMap({}));
    routeQueryParams$ = new BehaviorSubject<ParamMap>(convertToParamMap({}));

    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    router.navigate.and.resolveTo(true);

    toast = jasmine.createSpyObj<UiToastService>('UiToastService', [
      'error',
      'success',
      'warn',
    ]);

    const authService = jasmine.createSpyObj<AuthService>('AuthService', [
      'getUsername',
    ]);
    authService.getUsername.and.returnValue('alice');

    userService = jasmine.createSpyObj<UserService>('UserService', [
      'getAllUsers',
      'getProfilePictureUrl',
    ]);
    userService.getAllUsers.and.returnValue(of(sampleUsers));
    userService.getProfilePictureUrl.and.returnValue(null);

    privateChatService = jasmine.createSpyObj<PrivateChatService>(
      'PrivateChatService',
      ['getUserPrivateChats', 'getOrCreatePrivateChat'],
    );
    privateChatService.getUserPrivateChats.and.returnValue(
      of(samplePrivateChats),
    );

    groupService = jasmine.createSpyObj<GroupService>('GroupService', [
      'getUserGroups',
    ]);
    groupService.getUserGroups.and.returnValue(of(sampleGroups));

    await TestBed.configureTestingModule({
      imports: [HomeComponent],
      providers: [
        { provide: Router, useValue: router },
        {
          provide: ActivatedRoute,
          useValue: {
            data: routeData$.asObservable(),
            paramMap: routeParams$.asObservable(),
            queryParamMap: routeQueryParams$.asObservable(),
          },
        },
        { provide: UiToastService, useValue: toast },
        { provide: AuthService, useValue: authService },
        { provide: UserService, useValue: userService },
        { provide: PrivateChatService, useValue: privateChatService },
        { provide: GroupService, useValue: groupService },
      ],
    })
      .overrideComponent(HomeComponent, {
        remove: { imports: [PrivateChatDialogComponent] },
        add: { schemas: [NO_ERRORS_SCHEMA] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(HomeComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('navigates to /chats/private/:id when opening a private chat and /chats/group/:id for groups', () => {
    component.openPrivateChat(samplePrivateChats[0]);
    expect(router.navigate).toHaveBeenCalledWith(['/chats/private', 10]);

    component.openGroupChat(sampleGroups[0]);
    expect(router.navigate).toHaveBeenCalledWith(['/chats/group', 20]);
  });

  it('adds newly created private chat to list and navigates to its route', () => {
    const newChat = {
      id: 99,
      username1: 'alice',
      username2: 'charlie',
    } as PrivateChatDto;
    privateChatService.getOrCreatePrivateChat.and.returnValue(of(newChat));

    component.openChat('charlie');

    expect(component.privateChats.some((c) => c.id === 99)).toBeTrue();
    expect(router.navigate).toHaveBeenCalledWith(['/chats/private', 99]);
  });

  it('reopens private or group conversation directly from route params (refresh)', () => {
    routeData$.next({ chatType: 'private' });
    routeParams$.next(convertToParamMap({ id: '10' }));

    expect(component.privateChatId).toBe(10);
    expect(component.selectedUsername).toBe('bob');
    expect(component.activeChatKey).toBe('private:10');

    routeData$.next({ chatType: 'group' });
    routeParams$.next(convertToParamMap({ id: '20' }));

    expect(component.selectedGroupId).toBe(20);
    expect(component.selectedGroupName).toBe('Team');
    expect(component.privateChatId).toBeNull();
    expect(component.activeChatKey).toBe('group:20');
  });

  it('clears active chat when navigating back to root route', () => {
    routeData$.next({ chatType: 'private' });
    routeParams$.next(convertToParamMap({ id: '10' }));
    expect(component.privateChatId).toBe(10);

    router.navigate.calls.reset();
    routeData$.next({});
    routeParams$.next(convertToParamMap({}));

    expect(component.privateChatId).toBeNull();
    expect(component.selectedUsername).toBeNull();
    expect(component.activeChatKey).toBeNull();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('navigates to / and clears state when closeChat() is called', () => {
    routeData$.next({ chatType: 'private' });
    routeParams$.next(convertToParamMap({ id: '10' }));

    component.closeChat();

    expect(component.privateChatId).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(['/']);
  });

  it('redirects invalid or unauthorized chat IDs to / with an error toast', () => {
    routeData$.next({ chatType: 'private' });
    routeParams$.next(convertToParamMap({ id: 'abc' }));

    expect(toast.error).toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/'], { replaceUrl: true });

    toast.error.calls.reset();
    router.navigate.calls.reset();

    routeData$.next({ chatType: 'private' });
    routeParams$.next(convertToParamMap({ id: '999999' }));

    expect(toast.error).toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/'], { replaceUrl: true });
  });

  it('redirects legacy query params to the dedicated chat routes', () => {
    routeQueryParams$.next(convertToParamMap({ privateChatId: '10' }));
    expect(router.navigate).toHaveBeenCalledWith(['/chats/private', 10], {
      replaceUrl: true,
    });

    router.navigate.calls.reset();
    routeQueryParams$.next(convertToParamMap({ groupId: '20' }));
    expect(router.navigate).toHaveBeenCalledWith(['/chats/group', 20], {
      replaceUrl: true,
    });
  });
});
