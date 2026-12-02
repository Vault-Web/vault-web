import { CommonModule } from '@angular/common';
import { Component, HostListener, OnInit } from '@angular/core';
import { RouterModule } from '@angular/router';
import { ThemeService } from '../services/theme.service';
import { AuthService } from '../services/auth.service';
import { UserService } from '../services/user.service';
import {
  EXTERNAL_DOMAIN_LINKS,
  ExternalDomainLink,
  resolveExternalLinkUrl,
} from '../config/external-domains.config';

@Component({
  selector: 'app-navbar',
  imports: [CommonModule, RouterModule],
  templateUrl: './navbar.component.html',
  styleUrl: './navbar.component.scss',
})
// implements OnInit — this tells Angular to call ngOnInit() after the component is created
export class NavbarComponent implements OnInit {
  isMobileMenuOpen = false;
  isDomainDropdownOpen = false;
  isProfileMenuOpen = false;
  readonly externalDomainLinks: ExternalDomainLink[] = EXTERNAL_DOMAIN_LINKS;

  // Stores the full URL to the profile picture (e.g. "http://localhost:8080/uploads/...")
  // null means no picture is set — the template will show the fallback initial instead
  profilePictureUrl: string | null = null;

  constructor(
    public themeService: ThemeService,
    public authService: AuthService,
    private userService: UserService,
  ) {}

  /**
   * Loads the profile picture when the navbar initializes.
   */
  ngOnInit(): void {
    if (this.authService.isLoggedIn()) {
      // Subscribe to reactive profile picture updates
      this.userService.profilePicUrl$.subscribe((url) => {
        this.profilePictureUrl = url;
      });
      // Fetch initial picture
      this.userService.getProfilePicture().subscribe({
        error: () => {
          this.profilePictureUrl = null;
        },
      });
    }
  }

  /**
   * Returns the first letter of the username, uppercased.
   * Used as the fallback avatar text when no profile picture is set.
   * Example: username "alice" → returns "A"
   */
  get usernameInitial(): string {
    const username = this.authService.getUsername();
    return username ? username.charAt(0).toUpperCase() : '?';
  }

  @HostListener('document:click')
  closeDropdownsOnOutsideClick(): void {
    this.isDomainDropdownOpen = false;
    this.isProfileMenuOpen = false;
  }

  toggleMobileMenu(event: Event) {
    event.stopPropagation();
    this.closeDomainDropdown();
    this.closeProfileMenu();
    this.isMobileMenuOpen = !this.isMobileMenuOpen;
  }

  toggleProfileMenu(event: Event): void {
    event.stopPropagation();
    this.closeDomainDropdown();
    this.closeMobileMenu();
    this.isProfileMenuOpen = !this.isProfileMenuOpen;
  }

  closeProfileMenu(event?: Event, trigger?: HTMLButtonElement): void {
    if (!this.isProfileMenuOpen) return;
    event?.stopPropagation();
    this.isProfileMenuOpen = false;
    trigger?.focus();
  }

  closeMobileMenu() {
    this.isMobileMenuOpen = false;
  }

  toggleTheme() {
    this.themeService.toggleTheme();
  }

  toggleDomainDropdown(event: Event): void {
    if (!this.hasExternalLinks) {
      return;
    }
    event.stopPropagation();
    this.closeProfileMenu();
    this.isDomainDropdownOpen = !this.isDomainDropdownOpen;
  }

  closeDomainDropdown(event?: Event): void {
    event?.stopPropagation();
    this.isDomainDropdownOpen = false;
  }

  get isDarkTheme(): boolean {
    return this.themeService.getCurrentTheme() === 'dark';
  }

  get hasExternalLinks(): boolean {
    return this.externalDomainLinks.length > 0;
  }

  externalLinkUrl(link: ExternalDomainLink): string {
    return resolveExternalLinkUrl(link, this.authService.getToken());
  }

  openExternalLink(event: Event, link: ExternalDomainLink): void {
    this.closeMobileMenu();
    this.closeDomainDropdown(event);

    if (!link.forwardVaultWebToken || !this.authService.getToken()) {
      return;
    }

    event.preventDefault();
    this.authService.refresh().subscribe({
      next: (res) => {
        this.authService.saveToken(res.token);
        window.location.assign(resolveExternalLinkUrl(link, res.token));
      },
      error: () => {
        window.location.assign(this.externalLinkUrl(link));
      },
    });
  }

  logout(): void {
    this.closeMobileMenu();
    this.closeDomainDropdown();
    this.authService.logout();
  }
}
