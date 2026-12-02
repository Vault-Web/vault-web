package vaultWeb.exceptions;

/** The signed-in user supplied an incorrect password for a sensitive operation. */
public class IncorrectCurrentPasswordException extends UnauthorizedException {

  public IncorrectCurrentPasswordException() {
    super("Current password is incorrect");
  }
}
