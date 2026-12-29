package vaultWeb.services;

import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import vaultWeb.dtos.ProjectDto;
import vaultWeb.exceptions.ProjectConflictException;
import vaultWeb.exceptions.UnauthorizedException;
import vaultWeb.models.*;
import vaultWeb.models.ProjectMember.Role;
import vaultWeb.repositories.*;
import vaultWeb.services.auth.AuthService;

@Service
@RequiredArgsConstructor
@Transactional
public class ProjectService {
  private final ProjectRepository projects;
  private final ProjectMemberRepository members;
  private final ProjectResourceRepository resources;
  private final ProjectActivityRepository activity;
  private final UserRepository users;
  private final GroupMemberRepository groupMembers;
  private final AuthService auth;
  private final ProjectResourceResolver resolver;
  private final org.springframework.transaction.PlatformTransactionManager transactionManager;

  @Transactional(readOnly = true)
  public List<ProjectDto> list() {
    return members.findByUserIdOrderByProjectIdDesc(caller().getId()).stream()
        .map(ProjectService::summary)
        .toList();
  }

  private static ProjectDto summary(ProjectMember member) {
    Project project = member.getProject();
    return new ProjectDto(
        project.getId(),
        project.getName(),
        project.getDescription(),
        project.isArchived(),
        project.getCreatedAt(),
        member.getRole(),
        null,
        List.of(),
        List.of(),
        List.of());
  }

  public Long create(ProjectDto.Update input) {
    User caller = caller();
    Project project = new Project();
    metadata(project, input, caller);
    projects.save(project);
    ProjectMember owner = new ProjectMember();
    owner.setProject(project);
    owner.setUser(caller);
    owner.setRole(Role.OWNER);
    members.save(owner);
    event(project, caller, "PROJECT_CREATED");
    return project.getId();
  }

  @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
  public ProjectDto overview(Long id, String authorization) {
    var transaction =
        new org.springframework.transaction.support.TransactionTemplate(transactionManager);
    transaction.setReadOnly(true);
    var snapshot = transaction.execute(status -> snapshot(id));
    var dto = snapshot.dto();
    return new ProjectDto(
        dto.id(),
        dto.name(),
        dto.description(),
        dto.archived(),
        dto.createdAt(),
        dto.role(),
        dto.discussionGroupId(),
        dto.members(),
        resolver.resolveAll(snapshot.links(), snapshot.caller(), authorization),
        dto.activity());
  }

  private record OverviewSnapshot(ProjectDto dto, User caller, List<ProjectResourceLink> links) {}

  private OverviewSnapshot snapshot(Long id) {
    User caller = caller();
    Project project =
        projects.findById(id).orElseThrow(() -> new AccessDeniedException("Project unavailable"));
    Role role = membership(project, caller).getRole();
    Long discussion = project.getDiscussionGroupId();
    if (discussion != null
        && groupMembers.findByGroupIdAndUserId(discussion, caller.getId()).isEmpty())
      discussion = null;
    // Copy only the fields needed for Cloud checks while lazy associations are available.
    List<ProjectResourceLink> links =
        resources.findByProjectIdOrderByIdAsc(id).stream()
            .map(
                r -> {
                  var copy = new ProjectResourceLink();
                  var owner = new User();
                  owner.setId(r.getOwner().getId());
                  owner.setUsername(r.getOwner().getUsername());
                  copy.setId(r.getId());
                  copy.setOwner(owner);
                  copy.setPath(r.getPath());
                  copy.setFolder(r.isFolder());
                  return copy;
                })
            .toList();
    return new OverviewSnapshot(
        new ProjectDto(
            project.getId(),
            project.getName(),
            project.getDescription(),
            project.isArchived(),
            project.getCreatedAt(),
            role,
            discussion,
            members.findByProjectIdOrderByIdAsc(id).stream()
                .map(
                    m ->
                        new ProjectDto.Member(
                            m.getUser().getId(), m.getUser().getUsername(), m.getRole()))
                .toList(),
            List.of(),
            activity.findTop50ByProjectIdOrderByIdDesc(id).stream()
                .map(a -> new ProjectDto.Activity(a.getEvent(), a.getActor(), a.getCreatedAt()))
                .toList()),
        caller,
        links);
  }

  public void update(Long id, ProjectDto.Update input) {
    User caller = caller();
    Project p = locked(id, caller);
    requireAdmin(membership(p, caller));
    Long previousDiscussion = p.getDiscussionGroupId();
    if (input.archived() != null) {
      p.setArchived(input.archived());
      event(p, caller, p.isArchived() ? "PROJECT_ARCHIVED" : "PROJECT_REOPENED");
    }
    if (input.name() != null
        || input.description() != null
        || input.discussionGroupId() != null
        || Boolean.TRUE.equals(input.clearDiscussion())) {
      active(p);
      metadata(p, input, caller);
      event(p, caller, "PROJECT_UPDATED");
      if (!java.util.Objects.equals(previousDiscussion, p.getDiscussionGroupId()))
        event(p, caller, "DISCUSSION_LINK_CHANGED");
    }
  }

  public void member(Long id, ProjectDto.Membership input) {
    User caller = caller();
    Project p = locked(id, caller);
    ProjectMember actor = membership(p, caller);
    requireAdmin(actor);
    active(p);
    if (input.username() == null || input.role() == null)
      throw new IllegalArgumentException("Member and role required");
    User user =
        users
            .findByUsername(input.username())
            .orElseThrow(() -> new IllegalArgumentException("Unknown user"));
    var existing = members.findByProjectIdAndUserId(id, user.getId());
    if (actor.getRole() != Role.OWNER
        && (input.role() != Role.MEMBER
            || existing.map(m -> m.getRole() != Role.MEMBER).orElse(false))) denied();
    ProjectMember m = existing.orElseGet(ProjectMember::new);
    if (existing.isPresent() && m.getRole() == Role.OWNER && input.role() != Role.OWNER)
      lastOwner(p, m);
    if (existing.isEmpty() && members.findByProjectIdOrderByIdAsc(id).size() >= 100)
      throw new IllegalArgumentException("Member limit reached");
    m.setProject(p);
    m.setUser(user);
    m.setRole(input.role());
    members.save(m);
    event(p, caller, existing.isPresent() ? "MEMBER_ROLE_CHANGED" : "MEMBER_ADDED");
  }

  public void removeMember(Long id, Long userId, boolean leave) {
    User caller = caller();
    Project p = locked(id, caller);
    ProjectMember actor = membership(p, caller);
    Long targetId = leave ? caller.getId() : userId;
    ProjectMember target =
        members
            .findByProjectIdAndUserId(id, targetId)
            .orElseThrow(() -> new IllegalArgumentException("Unknown member"));
    if (!leave) {
      active(p);
      requireAdmin(actor);
      if (actor.getRole() != Role.OWNER && target.getRole() != Role.MEMBER) denied();
    }
    lastOwner(p, target);
    members.delete(target);
    event(p, caller, leave ? "MEMBER_LEFT" : "MEMBER_REMOVED");
  }

  @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
  public void link(Long id, ProjectDto.Link input, String authorization) {
    var transaction =
        new org.springframework.transaction.support.TransactionTemplate(transactionManager);
    transaction.setReadOnly(true);
    User caller =
        transaction.execute(
            status -> {
              User user = caller();
              Project p =
                  projects
                      .findById(id)
                      .orElseThrow(() -> new AccessDeniedException("Project unavailable"));
              canLink(p, user);
              return user;
            });
    ProjectResourceLink link = new ProjectResourceLink();
    link.setOwner(caller);
    link.setPath(ProjectResourceResolver.canonical(input.path()));
    link.setFolder(input.folder());
    if (!resolver.resolve(link, caller, authorization).available()) denied();
    transaction.setReadOnly(false);
    transaction.executeWithoutResult(
        status -> {
          Project p = locked(id, caller);
          canLink(p, caller);
          link.setProject(p);
          resources.save(link);
          event(p, caller, "RESOURCE_LINKED");
        });
  }

  private void canLink(Project p, User caller) {
    requireAdmin(membership(p, caller));
    active(p);
    if (resources.findByProjectIdOrderByIdAsc(p.getId()).size() >= 50)
      throw new IllegalArgumentException("Resource limit reached");
  }

  public void unlink(Long id, Long linkId) {
    User caller = caller();
    Project p = locked(id, caller);
    requireAdmin(membership(p, caller));
    active(p);
    ProjectResourceLink link =
        resources
            .findById(linkId)
            .filter(r -> r.getProject().getId().equals(id))
            .orElseThrow(() -> new IllegalArgumentException("Unknown reference"));
    resources.delete(link);
    event(p, caller, "RESOURCE_UNLINKED");
  }

  public void delete(Long id) {
    User caller = caller();
    Project p = locked(id, caller);
    if (membership(p, caller).getRole() != Role.OWNER) denied();
    resources.deleteByProjectId(id);
    activity.deleteByProjectId(id);
    members.deleteByProjectId(id);
    projects.delete(p);
  }

  private User caller() {
    User user = auth.getCurrentUser();
    if (user == null) throw new UnauthorizedException("Authentication required");
    return user;
  }

  private Project locked(Long id, User caller) {
    // Check membership before taking a write lock on private metadata.
    if (!members.existsByProjectIdAndUserId(id, caller.getId())) denied();
    Project p =
        projects.lockById(id).orElseThrow(() -> new AccessDeniedException("Project unavailable"));
    membership(p, caller);
    return p;
  }

  private ProjectMember membership(Project p, User caller) {
    return members
        .findByProjectIdAndUserId(p.getId(), caller.getId())
        .orElseThrow(() -> new AccessDeniedException("Project unavailable"));
  }

  private void requireAdmin(ProjectMember m) {
    if (m.getRole() == Role.MEMBER) denied();
  }

  private void denied() {
    throw new AccessDeniedException("Project operation unavailable");
  }

  private void active(Project p) {
    if (p.isArchived()) throw new ProjectConflictException("Project is archived");
  }

  private void lastOwner(Project p, ProjectMember m) {
    if (m.getRole() == Role.OWNER && members.countByProjectIdAndRole(p.getId(), Role.OWNER) <= 1)
      throw new ProjectConflictException("A project must retain an owner");
  }

  private void metadata(Project p, ProjectDto.Update input, User caller) {
    if ((input.name() != null && (input.name().isBlank() || input.name().length() > 120))
        || (p.getId() == null && input.name() == null)
        || (input.description() != null && input.description().length() > 2000))
      throw new IllegalArgumentException("Invalid project metadata");
    if (Boolean.TRUE.equals(input.clearDiscussion()) && input.discussionGroupId() != null)
      throw new IllegalArgumentException("Cannot set and clear discussion together");
    if (input.discussionGroupId() != null
        && groupMembers.findByGroupIdAndUserId(input.discussionGroupId(), caller.getId()).isEmpty())
      denied();
    if (input.name() != null) p.setName(input.name().strip());
    if (input.description() != null) p.setDescription(input.description());
    if (input.discussionGroupId() != null) p.setDiscussionGroupId(input.discussionGroupId());
    if (Boolean.TRUE.equals(input.clearDiscussion())) p.setDiscussionGroupId(null);
  }

  private void event(Project p, User caller, String name) {
    ProjectActivity a = new ProjectActivity();
    a.setProject(p);
    a.setActor(caller.getUsername());
    a.setEvent(name);
    activity.save(a);
  }
}
