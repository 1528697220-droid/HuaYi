from pydantic import BaseModel, Field, field_validator


def validate_alnum_password(value: str) -> str:
    if not value.isascii() or not value.isalnum():
        raise ValueError("密码只能使用英文字母和数字，长度为 6-10 位")
    return value


def validate_recovery_code(value: str) -> str:
    if not value.isdigit() or not 4 <= len(value) <= 6:
        raise ValueError("找回码只能使用 4-6 位数字")
    return value


def validate_username(value: str) -> str:
    trimmed = value.strip()
    if not trimmed.isascii() or not trimmed.isalnum():
        raise ValueError("用户名只能使用英文字母和数字，长度为 3-64 位")
    return trimmed


class RegisterRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=6, max_length=10)
    recovery_code: str = Field(min_length=4, max_length=6)
    nickname: str | None = Field(default=None, max_length=64)

    @field_validator("username")
    @classmethod
    def validate_register_username(cls, value: str) -> str:
        return validate_username(value)

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        return validate_alnum_password(value)

    @field_validator("recovery_code")
    @classmethod
    def validate_register_recovery_code(cls, value: str) -> str:
        return validate_recovery_code(value)


class LoginRequest(BaseModel):
    username: str
    password: str


class ResetPasswordRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    recovery_code: str = Field(min_length=4, max_length=6)
    new_password: str = Field(min_length=6, max_length=10)

    @field_validator("recovery_code")
    @classmethod
    def validate_reset_recovery_code(cls, value: str) -> str:
        return validate_recovery_code(value)

    @field_validator("new_password")
    @classmethod
    def validate_new_password(cls, value: str) -> str:
        return validate_alnum_password(value)


class UpdateProfileRequest(BaseModel):
    nickname: str | None = Field(default=None, max_length=64)


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=6, max_length=10)

    @field_validator("new_password")
    @classmethod
    def validate_change_password(cls, value: str) -> str:
        return validate_alnum_password(value)


class UpdateRecoveryCodeRequest(BaseModel):
    password: str
    new_recovery_code: str = Field(min_length=4, max_length=6)

    @field_validator("new_recovery_code")
    @classmethod
    def validate_update_recovery_code(cls, value: str) -> str:
        return validate_recovery_code(value)


class UserResponse(BaseModel):
    id: int
    username: str
    nickname: str | None
    remaining_seconds: int
    is_admin: bool


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse
