// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../CarbonCreditNFT.sol";

contract CarbonCreditNFTTest is Test {
    CarbonCreditNFT private nft;

    address private constant MINTER = address(0xBEEF);
    address private constant ORACLE = address(0xCAFE);
    address private constant RECIPIENT = address(0xA11CE);
    address private constant OUTSIDER = address(0xBAD);

    function setUp() public {
        nft = new CarbonCreditNFT(address(this), MINTER, ORACLE, "https://metadata.example/");
    }

    function _attest(string memory serial) internal {
        bytes32 verra = nft.PROTOCOL_VERRA();
        vm.prank(ORACLE);
        nft.attestCertification(
            CarbonCreditNFT.RegistryProtocol.Verra,
            serial,
            verra,
            CarbonCreditNFT.CertificationStatus.Verified,
            0,
            keccak256("validation")
        );
    }

    function _mint(address recipient, string memory serial) internal returns (uint256) {
        _attest(serial);
        vm.prank(MINTER);
        return nft.mintVerifiedCredit(
            recipient,
            CarbonCreditNFT.RegistryProtocol.Verra,
            "project-1",
            2024,
            100,
            serial,
            "ipfs://credit-metadata",
            keccak256("validation")
        );
    }

    function testConstructorAssignsExpectedRolesAndStartsTokenIdsAtOne() public {
        assertTrue(nft.hasRole(nft.DEFAULT_ADMIN_ROLE(), address(this)));
        assertTrue(nft.hasRole(nft.ADMIN_ROLE(), address(this)));
        assertTrue(nft.hasRole(nft.MINTER_ROLE(), MINTER));
        assertTrue(nft.hasRole(nft.MINTER_ROLE(), ORACLE));
        assertTrue(nft.hasRole(nft.ORACLE_ROLE(), ORACLE));

        uint256 tokenId = _mint(RECIPIENT, "VR-001");
        assertEq(tokenId, 1);
        assertEq(nft.ownerOf(tokenId), RECIPIENT);
        assertEq(nft.tokenURI(tokenId), "https://metadata.example/ipfs://credit-metadata");
    }

    function testMintRejectsCallerWithoutMinterRole() public {
        _attest("VR-002");
        vm.expectRevert();
        vm.prank(OUTSIDER);
        nft.mintVerifiedCredit(
            RECIPIENT,
            CarbonCreditNFT.RegistryProtocol.Verra,
            "project-1",
            2024,
            100,
            "VR-002",
            "ipfs://metadata",
            bytes32(0)
        );
    }

    function testMintRequiresVerifiedOracleAttestation() public {
        vm.prank(MINTER);
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "CarbonCreditNFT: certification not verified"));
        nft.mintVerifiedCredit(
            RECIPIENT,
            CarbonCreditNFT.RegistryProtocol.Verra,
            "project-1",
            2024,
            100,
            "VR-003",
            "ipfs://metadata",
            bytes32(0)
        );
    }

    function testMintRecordsCreditAndPreventsDuplicateSerials() public {
        uint256 tokenId = _mint(RECIPIENT, "VR-004");

        assertEq(nft.totalSupply(), 1);
        assertEq(nft.balanceOf(RECIPIENT), 1);
        assertTrue(nft.isSerialMinted(CarbonCreditNFT.RegistryProtocol.Verra, "VR-004"));
        assertEq(nft.protocolString(tokenId), "verra");
        assertTrue(nft.isCertificationValid(tokenId));

        _attest("VR-004");
        vm.prank(MINTER);
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "CarbonCreditNFT: serial already minted"));
        nft.mintVerifiedCredit(
            RECIPIENT,
            CarbonCreditNFT.RegistryProtocol.Verra,
            "project-1",
            2024,
            100,
            "VR-004",
            "ipfs://duplicate",
            bytes32(0)
        );
    }

    function testMintRejectsExpiredCertification() public {
        vm.warp(2_000_000);
        bytes32 verra = nft.PROTOCOL_VERRA();
        vm.prank(ORACLE);
        nft.attestCertification(
            CarbonCreditNFT.RegistryProtocol.Verra,
            "VR-005",
            verra,
            CarbonCreditNFT.CertificationStatus.Verified,
            uint64(block.timestamp - 1),
            bytes32(0)
        );

        vm.prank(MINTER);
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "CarbonCreditNFT: certification expired"));
        nft.mintVerifiedCredit(
            RECIPIENT,
            CarbonCreditNFT.RegistryProtocol.Verra,
            "project-1",
            2024,
            100,
            "VR-005",
            "ipfs://metadata",
            bytes32(0)
        );
    }

    function testRetirementBurnsTokenAndPreservesSerialAuditRecord() public {
        uint256 tokenId = _mint(RECIPIENT, "VR-006");

        vm.prank(RECIPIENT);
        nft.retireCredit(tokenId, "used for verified offset");

        assertEq(nft.totalSupply(), 0);
        assertEq(nft.balanceOf(RECIPIENT), 0);
        assertTrue(nft.isSerialMinted(CarbonCreditNFT.RegistryProtocol.Verra, "VR-006"));
        vm.expectRevert();
        nft.ownerOf(tokenId);
    }

    function testRetirementRejectsUnapprovedNonOwner() public {
        uint256 tokenId = _mint(RECIPIENT, "VR-007");

        vm.expectRevert(abi.encodeWithSignature("Error(string)", "CarbonCreditNFT: not owner nor approved"));
        vm.prank(OUTSIDER);
        nft.retireCredit(tokenId, "unauthorized");
    }

    function testOnlyOracleCanAttestCertification() public {
        bytes32 verra = nft.PROTOCOL_VERRA();
        vm.expectRevert();
        vm.prank(OUTSIDER);
        nft.attestCertification(
            CarbonCreditNFT.RegistryProtocol.Verra,
            "VR-008",
            verra,
            CarbonCreditNFT.CertificationStatus.Verified,
            0,
            bytes32(0)
        );
    }

    function testOnlyAdminCanUpdateMetadataUri() public {
        uint256 tokenId = _mint(RECIPIENT, "VR-009");

        vm.expectRevert();
        vm.prank(OUTSIDER);
        nft.updateTokenURI(tokenId, "ipfs://attacker");

        nft.updateTokenURI(tokenId, "ipfs://updated");
        assertEq(nft.tokenURI(tokenId), "https://metadata.example/ipfs://updated");
    }
}
